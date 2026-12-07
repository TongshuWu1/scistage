import { z } from 'zod'
import { migrateTextProps, RichText } from './richtext'
import { AssetRef, Background, FontChoice, Theme } from './theme'
import { Controls, Footer } from './controls'

export { AssetRef }

/** Current on-disk format version. Bump it and add a migration when the format changes. */
export const SCHEMA_VERSION = 3

const id = z.string().min(1)

/** Position and size in logical slide pixels (the stage is canvas.width x canvas.height). */
export const Layout = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive()
})

/** Click step at which a component appears. 0 = visible as soon as the slide opens. */
const step = z.number().int().min(0).default(0)

/** What the user calls the object, shown in the Properties panel. Without one, the panel shows the kind ("Rectangle"). */
const name = z.string().max(80).optional()

/**
 * How far the object is turned: degrees, clockwise, around the centre of its layout box. The layout
 * itself stays the upright box. Any number is accepted and kept as 0 <= r < 360, to one decimal.
 */
export const normalizeRotation = (r: number): number => {
  const n = Math.round((((r % 360) + 360) % 360) * 10) / 10
  return n >= 360 ? 0 : n
}
const rotation = z.number().transform(normalizeRotation).default(0)
/** Locked against moving, resizing and deleting by hand. A guard in the editor, not a permission: commands still change it. */
const locked = z.boolean().default(false)
/** Not drawn while editing, so what lies under it can be reached. It still shows in the slide show and in every export. */
const hidden = z.boolean().default(false)
/** A shadow behind the object, or null for none. The offset is in slide directions, also when the object is turned. */
export const Shadow = z.object({
  /** A CSS colour or a theme reference such as "theme:text". */
  color: z.string().default('#000000'),
  opacity: z.number().min(0).max(1).default(0.25),
  blur: z.number().min(0).max(200).default(24),
  x: z.number().min(-200).max(200).default(0),
  y: z.number().min(-200).max(200).default(8)
})
const shadow = Shadow.nullable().default(null)
/** The ready-made shadows of the Shadow panel. Soft is what a new shadow starts as (the defaults above). */
export const SHADOW_PRESETS = {
  soft: { x: 0, y: 8, blur: 24, opacity: 0.25 },
  lifted: { x: 0, y: 18, blur: 40, opacity: 0.3 },
  hard: { x: 6, y: 6, blur: 0, opacity: 0.35 }
} as const
export type ShadowPreset = keyof typeof SHADOW_PRESETS
/** Which ready-made shadow these numbers are, or null for one the user tuned by hand. */
export function shadowPresetOf(s: { x: number; y: number; blur: number; opacity: number }): ShadowPreset | null {
  return (Object.keys(SHADOW_PRESETS) as ShadowPreset[]).find((k) => (['x', 'y', 'blur', 'opacity'] as const).every((f) => SHADOW_PRESETS[k][f] === s[f])) ?? null
}
/** Room between the edge of the box and its text, in slide pixels. */
const paddingOf = (t: number, r: number, b: number, l: number) => {
  const side = z.number().min(0).max(400)
  return z.object({ t: side, r: side, b: side, l: side }).default({ t, r, b, l })
}
/** The ids of the slide layouts (see layouts in sample.ts). */
export const SLIDE_LAYOUTS = ['title', 'content', 'two', 'section', 'titleOnly', 'blank'] as const

const valign = z.enum(['top', 'middle', 'bottom'])

export const TextComponent = z.object({
  id,
  type: z.literal('text'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  /** The part this box plays in its slide's layout, if it came from one. */
  role: z.enum(['title', 'subtitle', 'body', 'body2']).optional(),
  // fontSize, bold, italic, font, color and align are the box's defaults; runs in content can override them.
  // Every colour in this file is a CSS colour or a theme reference such as "theme:accent1".
  props: z.preprocess(
    migrateTextProps,
    z.object({
      content: RichText.default([]),
      fontSize: z.number().positive().default(40),
      bold: z.boolean().default(false),
      italic: z.boolean().default(false),
      font: FontChoice.default('sans'),
      color: z.string().default('#1f2328'),
      align: z.enum(['left', 'center', 'right']).default('left'),
      valign: valign.default('top'),
      /** shrink = make the text smaller when it does not fit; grow = make the box as tall as the text. */
      autofit: z.enum(['none', 'shrink', 'grow']).default('none'),
      padding: paddingOf(0, 0, 0, 0),
      shadow
    })
  )
})

export const LatexComponent = z.object({
  id,
  type: z.literal('latex'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  props: z.object({
    latex: z.string(),
    fontSize: z.number().positive().default(48),
    color: z.string().default('#1f2328')
  })
})

/** How media fills its box: cover = fill and trim, contain = fit inside, stretch = distort to fit. */
const fit = z.enum(['cover', 'contain', 'stretch'])

export const ImageComponent = z.object({
  id,
  type: z.literal('image'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  props: z.object({
    src: AssetRef,
    alt: z.string().default(''),
    fit: fit.default('cover'),
    /** Fraction of the image trimmed from each side, 0 to 1. */
    crop: z
      .object({ l: z.number().min(0).max(1), t: z.number().min(0).max(1), r: z.number().min(0).max(1), b: z.number().min(0).max(1) })
      .refine((c) => c.l + c.r < 1 && c.t + c.b < 1, 'crop removes the whole image')
      .default({ l: 0, t: 0, r: 0, b: 0 }),
    radius: z.number().min(0).default(0),
    opacity: z.number().min(0).max(1).default(1),
    border: z.object({ color: z.string(), width: z.number().min(0) }).default({ color: '#1b1f24', width: 0 }),
    shadow
  })
})

export const VideoComponent = z.object({
  id,
  type: z.literal('video'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  props: z.object({
    src: AssetRef,
    poster: AssetRef.optional(),
    autoplay: z.boolean().default(true),
    loop: z.boolean().default(false),
    muted: z.boolean().default(false),
    /** Trim, in seconds. end = null plays to the end of the file. */
    start: z.number().min(0).default(0),
    end: z.number().min(0).nullable().default(null),
    controls: z.enum(['hover', 'always', 'none']).default('hover'),
    fit: fit.default('contain'),
    radius: z.number().min(0).default(0),
    shadow
  })
})

/** Outline of a shape, or the line itself for lines and arrows. */
const strokeOf = (width: number) =>
  z
    .object({
      color: z.string().default('#1b1f24'),
      width: z.number().min(0).default(width),
      dash: z.enum(['solid', 'dash', 'dot']).default('solid')
    })
    .default({ color: '#1b1f24', width, dash: 'solid' })

export const SHAPES = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'chevron'] as const

export const ShapeComponent = z.object({
  id,
  type: z.literal('shape'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  props: z.preprocess(migrateTextProps, z.object({
    shape: z.enum(SHAPES).default('rect'),
    fill: z.string().default('#dbe7fb'),
    stroke: strokeOf(2),
    /** Corner radius, used by roundRect. */
    radius: z.number().min(0).default(24),
    opacity: z.number().min(0).max(1).default(1),
    /** Text inside the shape. */
    content: RichText.default([]),
    valign: valign.default('middle'),
    fontSize: z.number().positive().default(32),
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
    font: FontChoice.default('sans'),
    color: z.string().default('#1b1f24'),
    align: z.enum(['left', 'center', 'right']).default('center'),
    // The room shapes always gave their text, now a setting.
    padding: paddingOf(12, 20, 12, 20),
    shadow
  }))
})

const point = z.tuple([z.number(), z.number()])
const cap = z.enum(['none', 'arrow', 'dot'])

/** A line or arrow. It has two end points instead of a box, so it can be perfectly flat. */
export const LineComponent = z.object({
  id,
  type: z.literal('line'),
  name,
  step,
  locked,
  hidden,
  props: z.object({
    points: z.tuple([point, point]),
    stroke: strokeOf(4),
    startCap: cap.default('none'),
    endCap: cap.default('none'),
    shadow
  })
})

/**
 * Objects that move, resize and appear as one. Children are positioned relative to the
 * group's top-left corner, and a group may contain other groups.
 */
export const GroupComponent = z.object({
  id,
  type: z.literal('group'),
  name,
  layout: Layout,
  step,
  rotation,
  locked,
  hidden,
  get children() {
    return z.array(Component).min(1)
  }
})

export const Component = z.discriminatedUnion('type', [
  TextComponent,
  LatexComponent,
  ImageComponent,
  VideoComponent,
  ShapeComponent,
  LineComponent,
  GroupComponent
])

export const Slide = z.object({
  id,
  background: Background.default({ kind: 'theme' }),
  /** Speaker notes: plain text, shown only to the presenter. */
  notes: z.string().default(''),
  /** The layout the slide was made with or last changed to. Null for slides older than layouts. */
  layout: z.enum(SLIDE_LAYOUTS).nullable().default(null),
  /** A new section starts at this slide, with this name. Left out: the slide is in the section of the slides before it. */
  section: z.string().max(80).optional(),
  /** Draw the deck's footer on this slide. Off for title slides, say. */
  showFooter: z.boolean().default(true),
  components: z.array(Component)
})

export const Deck = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  title: z.string().default('Untitled deck'),
  canvas: z
    .object({ width: z.number().positive(), height: z.number().positive() })
    .default({ width: 1920, height: 1080 }),
  /** Text and slide number at the bottom of every slide. Part of the slide: shown in the editor, the show and every export. */
  footer: Footer.prefault({}),
  /** How the slide show controls look (spec C). Drawn over the window during a show, never on the slide. */
  controls: Controls.prefault({}),
  /** Named colours, fonts and the default background. Colours anywhere may point at it with "theme:<name>". */
  theme: Theme,
  slides: z.array(Slide).min(1)
})

export type Layout = z.infer<typeof Layout>
export type Component = z.infer<typeof Component>
export type TextComponent = z.infer<typeof TextComponent>
export type LatexComponent = z.infer<typeof LatexComponent>
export type ImageComponent = z.infer<typeof ImageComponent>
export type VideoComponent = z.infer<typeof VideoComponent>
export type ShapeComponent = z.infer<typeof ShapeComponent>
export type LineComponent = z.infer<typeof LineComponent>
export type GroupComponent = z.infer<typeof GroupComponent>
export type Shadow = z.infer<typeof Shadow>
export type Stroke = ShapeComponent['props']['stroke']
export type Crop = ImageComponent['props']['crop']
export type Slide = z.infer<typeof Slide>
export type Deck = z.infer<typeof Deck>

/** Ids of these objects and of everything inside their groups. */
export function allIds(components: Component[]): string[] {
  return components.flatMap((c) => (c.type === 'group' ? [c.id, ...allIds(c.children)] : [c.id]))
}

export type ParseResult = { ok: true; deck: Deck } | { ok: false; error: string }

/** Validate untrusted JSON text (a project file, or output from a coding agent). */
export function parseDeck(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${(e as Error).message}` }
  }
  // Older formats are brought up to date first.
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const v = (raw as Record<string, unknown>)['schemaVersion']
    if (typeof v === 'number' && v > SCHEMA_VERSION) return { ok: false, error: `This presentation was made with a newer SciStage (format ${v}). Update SciStage to open it.` }
    if (v === 1 || v === 2) raw = migrateTo3(raw as Record<string, unknown>)
  }
  const result = Deck.safeParse(raw)
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')
    return { ok: false, error: `Project file does not match the SciStage format:\n${issues}` }
  }
  const ids = new Set<string>()
  for (const s of result.data.slides) {
    for (const key of [s.id, ...allIds(s.components)]) {
      if (ids.has(key)) return { ok: false, error: `Duplicate id "${key}"` }
      ids.add(key)
    }
  }
  return { ok: true, deck: result.data }
}

/**
 * Formats 1 and 2 to 3. Format 1 to 2 changes nothing (every field new in 2 has a default).
 * 2 to 3: "slideNumbers" becomes the footer's number; controls, sections and showFooter get their defaults.
 */
function migrateTo3(raw: Record<string, unknown>): Record<string, unknown> {
  const { slideNumbers, ...rest } = raw
  return { ...rest, schemaVersion: 3, footer: { text: '', number: typeof slideNumbers === 'boolean' ? slideNumbers : true } }
}

export function serializeDeck(deck: Deck): string {
  return JSON.stringify(deck, null, 2) + '\n'
}

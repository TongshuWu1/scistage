import { z } from 'zod'
import { migrateTextProps, RichText } from './richtext'
import { AssetRef, Background, FontChoice, Theme } from './theme'
import { Controls, Footer } from './controls'
import { Arrange, HtmlIdentity } from './html'

export { AssetRef }

/** Current on-disk format version. Bump it and add a migration when the format changes. */
export const SCHEMA_VERSION = 12
/**
 * The format in which a use may leave objects out of `$others` (ModuleUse.except) and a module's knob may show
 * only for one choice of another knob (shownWhen), spec A4b. Nothing changes in an older file. The number went up
 * so that an older SciStage refuses such a deck instead of dimming the objects the person ticked out, or dropping
 * the list when it autosaves.
 */
export const EXCEPT_FORMAT = 12
/**
 * The format in which animation modules came in (spec A4): deck.moduleDefs, slide.uses and `use` on an item.
 * Nothing changes in an older file. The number went up so that an older SciStage refuses a deck with uses
 * instead of opening it, letting hand edits drift from them, and autosaving it without them.
 */
export const MODULES_FORMAT = 11
/**
 * The format in which clicks may animate objects of imported HTML slides inside groups, and the "classes"
 * clip came in (spec I 8). Nothing changes in a file below it, but an older SciStage must refuse such a
 * file rather than show every nested object at once. The number is the next free one when this merges.
 */
export const NESTED_TARGETS_FORMAT = 8
/** The format in which clicks became lists of clips (slide.beats) and objects lost their `step` number. Every older file, 3 or 5, still has steps. */
export const BEATS_FORMAT = 6

const id = z.string().min(1)

/** Position and size in logical slide pixels (the stage is canvas.width x canvas.height). */
export const Layout = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive()
})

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
/**
 * How see-through the whole object is, 0 to 1 (format 11, spec A4: Focus dims objects through it). Left out = 1.
 * Shapes and images had their own opacity before and keep it (with a default of 1). Imported HTML-layer objects
 * never animate it: their page draws them (PAGE_OWNED in motion.ts).
 */
const opacity = z.number().min(0).max(1).optional()
/** The element this object was in an HTML deck (spec I, format 5). Left out on SciStage's own objects, which draw as always. */
const html = HtmlIdentity.optional()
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
  rotation,
  locked,
  hidden,
  html,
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
      /** A font weight other than regular (400) and bold (700), such as 600. Left out: bold decides. */
      weight: z.number().int().min(100).max(900).optional(),
      italic: z.boolean().default(false),
      font: FontChoice.default('sans'),
      color: z.string().default('#1f2328'),
      align: z.enum(['left', 'center', 'right']).default('left'),
      valign: valign.default('top'),
      /** shrink = make the text smaller when it does not fit; grow = make the box as tall as the text. */
      autofit: z.enum(['none', 'shrink', 'grow']).default('none'),
      padding: paddingOf(0, 0, 0, 0),
      shadow,
      /** paragraphs = the paragraphs show one by one, a click each, starting on the click the box appears. */
      reveal: z.enum(['all', 'paragraphs']).default('all'),
      opacity
    })
  )
})

export const LatexComponent = z.object({
  id,
  type: z.literal('latex'),
  name,
  layout: Layout,
  rotation,
  locked,
  hidden,
  html,
  props: z.object({
    latex: z.string(),
    fontSize: z.number().positive().default(48),
    color: z.string().default('#1f2328'),
    opacity
  })
})

/** How media fills its box: cover = fill and trim, contain = fit inside, stretch = distort to fit. */
const fit = z.enum(['cover', 'contain', 'stretch'])

export const ImageComponent = z.object({
  id,
  type: z.literal('image'),
  name,
  layout: Layout,
  rotation,
  locked,
  hidden,
  html,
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
  rotation,
  locked,
  hidden,
  html,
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
    shadow,
    opacity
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
  rotation,
  locked,
  hidden,
  html,
  props: z.preprocess(migrateTextProps, z.object({
    shape: z.enum(SHAPES).default('rect'),
    fill: z.string().default('#dbe7fb'),
    /** null = no outline: stored as width 0, which is what "no outline" is everywhere else. */
    stroke: z.preprocess((v) => (v === null ? { width: 0 } : v), strokeOf(2)),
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
  locked,
  hidden,
  html,
  props: z.object({
    points: z.tuple([point, point]),
    stroke: strokeOf(4),
    startCap: cap.default('none'),
    endCap: cap.default('none'),
    shadow,
    opacity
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
  rotation,
  locked,
  hidden,
  html,
  /** How the children are placed. Left out = free, by their x/y (as always). */
  props: z.object({ arrange: Arrange.default('free'), opacity }).optional(),
  get children() {
    return z.array(Component).min(1)
  }
})

/** Fields every boxed object has. */
const boxed = { id, name, layout: Layout, rotation, locked, hidden, html }

/**
 * Raw HTML, kept exactly: the fallback for anything an import did not understand, so nothing is lost.
 * Drawn without its scripts, event handlers or javascript: links. Edited as code.
 */
export const HtmlComponent = z.object({
  ...boxed,
  type: z.literal('html'),
  props: z.object({
    /** The element's inner HTML (its own tag, classes and style are the object's identity). */
    code: z.string(),
    /** A picture of how it looked, for parts that need code or the network to show (an iframe). */
    poster: AssetRef.optional()
  })
})

/** An inline SVG, kept as markup. Its text stays real text in PDF. */
export const VectorComponent = z.object({
  ...boxed,
  type: z.literal('vector'),
  props: z.object({
    /** The whole <svg>…</svg> element. */
    svg: z.string()
  })
})

const TableCell = z.object({ html, content: RichText.default([]) })
const TableRow = z.object({
  html,
  /** The part of the table the row is in: <thead>, <tbody> or <tfoot>. */
  part: z.enum(['head', 'body', 'foot']).default('body'),
  cells: z.array(TableCell)
})
/** A table: rows of cells, each cell rich text, with HTML identity on the table, its rows and its cells (th or td). */
export const TableComponent = z.object({
  ...boxed,
  type: z.literal('table'),
  props: z.object({
    rows: z.array(TableRow).min(1)
  })
})

/**
 * A canvas drawn by the deck's code. The editor never runs that code: it shows the poster, a picture
 * taken at import, with a small "Live in the show" badge.
 */
export const CanvasComponent = z.object({
  ...boxed,
  type: z.literal('canvas'),
  props: z.object({
    /** The code module that draws it (spec I3). */
    module: z.string().optional(),
    poster: AssetRef.optional(),
    /** The canvas's drawing size in pixels (its width and height attributes). */
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional()
  })
})

export const Component = z.discriminatedUnion('type', [
  TextComponent,
  LatexComponent,
  ImageComponent,
  VideoComponent,
  ShapeComponent,
  LineComponent,
  GroupComponent,
  HtmlComponent,
  VectorComponent,
  TableComponent,
  CanvasComponent
])

/** How an animation moves through its time. The curves are in clips.ts. */
export const EASE_IDS = ['smooth', 'slowDown', 'speedUp', 'linear', 'overshoot', 'bounce', 'hold'] as const
/** A curve by reference: one of the presets above, the id of a curve saved in the deck (deck.eases), or "cubic-bezier(a,b,c,d)". */
export const EaseRef = z.string().min(1).max(120)
/** A curve saved in the presentation by name ("My curves"). x values (a and c) stay between 0 and 1. */
export const SavedEase = z.object({ id, name: z.string().min(1).max(80), bezier: z.tuple([z.number().min(0).max(1), z.number().min(-2).max(3), z.number().min(0).max(1), z.number().min(-2).max(3)]) })

// ---- clips people make themselves (spec A2). The same shape as the built-in ones in clips.ts. ----
const CLIP_KINDS = ['enter', 'exit', 'change', 'emphasis'] as const
const TRACK_PROPS = ['opacity', 'x', 'y', 'w', 'h', 'scale', 'rotate', 'clip', 'draw', 'fill', 'color', 'stroke'] as const
const ParamRef = z.strictObject({ $param: z.string().min(1) })
/** A key's value: see `Value` in clips.ts. */
const KeyValue = z.union([
  z.number(),
  z.string(),
  ParamRef,
  z.strictObject({ $from: z.literal(true).optional(), $to: z.literal(true).optional(), add: z.union([z.number(), ParamRef]), times: z.number().optional() }),
  z.strictObject({ $from: z.literal(true), scale: z.number() }),
  z.strictObject({ $mix: z.number().min(-5).max(5), add: z.number().optional() })
])
const ClipTrack = z.object({
  prop: z.enum(TRACK_PROPS),
  when: z.object({ param: z.string(), is: z.string() }).optional(),
  keys: z.array(z.object({ t: z.number().min(0).max(1), v: KeyValue, ease: EaseRef.optional() })).min(1).max(200)
})
const ClipParam = z.object({
  name: z.string().min(1).max(40),
  label: z.string().min(1).max(60),
  type: z.enum(['number', 'choice', 'color']),
  default: z.union([z.number(), z.string()]),
  min: z.number().optional(),
  max: z.number().optional(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })).optional()
})
/**
 * A clip saved in the presentation. Its id starts with "c-<kind>-", so that the kind of an animation (does the
 * object come, go, change or draw attention?) can be read from the use alone, as for the built-in ones.
 */
export const CustomClip = z
  .object({
    id: z.string().regex(/^c-(enter|exit|change|emphasis)-[A-Za-z0-9_-]{1,40}$/),
    name: z.string().min(1).max(80),
    kind: z.enum(CLIP_KINDS),
    ms: z.number().min(0).max(600000),
    ease: EaseRef,
    params: z.array(ClipParam).max(20).default([]),
    /** "auto" (change clips only): one track for every property that differs before and after. */
    tracks: z.union([z.literal('auto'), z.array(ClipTrack).max(40)]),
    repeat: ParamRef.optional(),
    easeEachPart: z.boolean().optional(),
    /** The built-in or clip it was copied from, shown as "based on Fly in". */
    from: z.string().optional(),
    custom: z.literal(true)
  })
  .refine((c) => c.id.startsWith(`c-${c.kind}-`), { message: 'The id of a clip must start with "c-<its kind>-".' })
  .refine((c) => c.tracks !== 'auto' || c.kind === 'change', { message: 'Only a change clip can have "auto" tracks.' })

/**
 * One animation: a clip (such as "fade-in") used on one object on one click. What a clip is and
 * which ones exist is in clips.ts; the rules for where an item may go are in motion.ts.
 */
export const ClipUse = z.object({
  id,
  /** The id of a top-level object of the slide (a group counts as one object), or of an object of an imported HTML slide at any depth (spec I 8). */
  target: id,
  /** A built-in clip's id. */
  clip: z.string().min(1),
  /** Milliseconds after the click at which it starts. */
  at: z.number().min(0).max(600000).default(0),
  /** How long it takes, in milliseconds. Left out: the clip's own length. */
  ms: z.number().min(0).max(600000).optional(),
  ease: EaseRef.optional(),
  /** The clip's knobs, such as { direction: "left", distance: 200 }. */
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
  /** "change" clips only: the values the object has from this click on, by path ("layout.x", "props.fill"). */
  set: z.record(z.string(), z.unknown()).optional(),
  /**
   * A curved way from where the object starts to where it ends, for a use that moves it. The two handles of a
   * cubic Bezier, in a frame where the straight line from start to end runs from (0,0) to (1,0) and v points
   * to the left of the direction of travel. So the bend keeps its shape when the end point is moved later.
   */
  path: z
    .object({
      c1: z.tuple([z.number().min(-20).max(20), z.number().min(-20).max(20)]),
      c2: z.tuple([z.number().min(-20).max(20), z.number().min(-20).max(20)]),
      /** Turn the object to follow the path. */
      turn: z.boolean().optional()
    })
    .optional(),
  /**
   * The module use (slide.uses) that made this item, spec A4 2.3. Such items are written only by expanding
   * their use: hand edits leave them alone (rule M10), and changing the use writes them again.
   */
  use: z.string().min(1).optional()
})

/** One click of a slide: everything that happens when the presenter clicks once. */
export const Beat = z.object({ id, items: z.array(ClipUse) })

/**
 * Something that plays at another moment than the presenter's next click (spec A3). Its items are clips
 * like a click's. The slide as it looks after each click (stateAt) never includes them.
 * - open: plays when the slide opens; loop true = forever, a number = that many times.
 * - click: plays when the object `on.click` is clicked in the show, without moving to the next click.
 *   toggle: the first click plays the items, the next plays them back to the start. replay: each click plays them again.
 */
export const OpenTrigger = z.object({
  id,
  on: z.object({ open: z.literal(true) }),
  loop: z.union([z.boolean(), z.number().int().min(1).max(1000)]).default(false),
  items: z.array(ClipUse)
})
export const ClickTrigger = z.object({
  id,
  on: z.object({ click: id }),
  mode: z.enum(['toggle', 'replay']),
  items: z.array(ClipUse)
})
export const Trigger = z.union([OpenTrigger, ClickTrigger])

// ---- animation modules (spec A4): a few animations that belong together, with slots and knobs ----
/** A knob's value, written where a module part takes a number, a choice or a colour: { "$knob": "duration" }. */
const KnobRef = z.strictObject({ $knob: z.string().min(1) })
/** One animation of a module: a clip played on every object of one slot. */
export const ModulePart = z.object({
  /** A slot name of the module, or "$others": every top-level object of the slide not in a slot (spec A4 2.1, M6). */
  slot: z.string().min(1),
  /** A built-in clip's id, or one of the deck's own. */
  clip: z.string().min(1),
  at: z.number().min(0).max(600000).default(0),
  ms: z.union([z.number().min(0).max(600000), KnobRef]).optional(),
  ease: EaseRef.optional(),
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean(), KnobRef])).optional(),
  /** "change" clips only: the values the objects have afterwards, by path. A value may be a KnobRef. */
  set: z.record(z.string(), z.unknown()).optional(),
  /** The part exists only while this knob has this choice. */
  when: z.object({ knob: z.string(), is: z.string() }).optional(),
  /** Milliseconds between the objects of a slot that takes several, in slot order. */
  stagger: z.number().min(0).max(60000).optional()
})
/** A knob of a module: like a clip's, and it may apply only while another (choice) knob has one value. */
export const ModuleKnob = ClipParam.extend({
  /** Shown (and used) only while this choice knob has this value: Direction only for a Wipe. Hidden otherwise. */
  shownWhen: z.object({ knob: z.string(), is: z.string() }).optional()
})
/** What starts a module's animations. The person may change only what the module allows. */
export const ModuleStart = z.union([
  z.object({ kind: z.literal('step') }),
  z.object({ kind: z.literal('clicked'), slot: z.string().min(1), mode: z.enum(['toggle', 'replay']) }),
  z.object({ kind: z.literal('open'), loop: z.union([z.boolean(), z.number().int().min(1).max(1000)]) })
])
/** A module of the presentation's own (the built-in ones live in modules.ts). Linked: changing it changes every use. */
export const ModuleDef = z.object({
  id: z.string().regex(/^m-[A-Za-z0-9_-]{1,40}$/),
  name: z.string().min(1).max(80),
  /** One or two plain sentences: shown in the library and given to Claude by get_blocks. */
  description: z.string().max(400).default(''),
  category: z.enum(['enter', 'exit', 'attention', 'change', 'text', 'interaction']),
  /** May be empty: a module can work on `$others` alone, or on what an earlier use touched (the built-in Unfocus). */
  slots: z
    .array(z.object({ name: z.string().min(1).max(40), label: z.string().min(1).max(60), many: z.boolean(), optional: z.boolean(), hint: z.string().max(200).optional() }))
    .max(8),
  knobs: z.array(ModuleKnob).max(20).default([]),
  start: ModuleStart,
  parts: z.array(ModulePart).min(1).max(40),
  /** The module it was copied from, shown as "based on Reveal". */
  from: z.string().optional(),
  custom: z.literal(true)
})
/**
 * A module used on a slide: which objects fill its slots, its knob values, and the click or trigger that holds
 * its animations. The animations themselves are ordinary items there, each with `use` set to this id (spec A4 2.3).
 */
export const ModuleUse = z.object({
  id: z.string().regex(/^u-[A-Za-z0-9_-]{1,60}$/),
  /** A built-in module's id ("reveal") or one of deck.moduleDefs. */
  module: z.string().min(1),
  /** Slot name to object ids. */
  slots: z.record(z.string(), z.array(id)),
  knobs: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
  /** Objects the person took out of `$others` (format 12): they are not dimmed, faded or otherwise touched by it. */
  except: z.array(id).max(500).optional(),
  /** The click (beat id) or the trigger (trigger id) whose items it wrote. */
  at: z.union([z.strictObject({ beat: id }), z.strictObject({ trigger: id })])
})

/** The original slide element: its identity, how its children are placed, and where it sat in the frame, measured at import. */
export const SlideRoot = z.object({
  html: HtmlIdentity.default({}),
  arrange: Arrange.default('flow'),
  box: Layout,
  /** Its display (flex, grid, block) as measured: decks hide the slides that are not showing with display: none. */
  display: z.string().regex(/^[a-z-]+( [a-z-]+)?$/).optional()
})

/** The elements around the slides in the original page, from <html> down to the slides' parent. */
export const Frame = z.object({ id, chain: z.array(HtmlIdentity) })

/** The deck's own CSS, after the rewrite rules of spec I 3.3. Kept in the file, so versions include it. */
export const DeckStyles = z.object({
  css: z.string(),
  /** The root font size of the original page in px: what 1rem was. */
  rem: z.number().positive().default(16),
  /** @font-face and @property rules, which go to the document because they do not work inside a shadow root. */
  docCss: z.string().default('')
})

/** One of the deck's own font files (in assets/). */
export const DeckFont = z.object({ family: z.string().min(1), weight: z.string().default('400'), style: z.string().default('normal'), file: AssetRef })

/**
 * A script of an imported deck that SciStage keeps (spec I 7.1), in its original order. It runs only in the
 * slide show and the exported file, never in the editor. Either a file the import copied (assets/code/…) or inline text.
 */
export const DeckCode = z.object({
  id,
  name: z.string().max(200),
  /** The script file: assets/code/<name> (spec I 7.1), or a plain asset. */
  file: z.string().regex(/^assets\/(code\/)?[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'must be a file in assets/ or assets/code/').optional(),
  text: z.string().optional(),
  /**
   * The script's type: "module" for an ES module, or a data type (application/json, text/plain…) for a
   * block that does not run and that the code reads by its element id. Left out: a classic script.
   * The player page writes every entry as a <script> with this type (and elementId) in this order.
   */
  type: z.string().regex(/^[A-Za-z0-9.+/-]+$/).max(100).optional(),
  /** The id of the script element, which data blocks are read by. */
  elementId: z.string().min(1).max(200).optional()
})

/** A piece of deck code that drives some elements (spec I 7.2): a canvas names it with props.module. */
export const CodeModule = z.object({
  id,
  name: z.string().max(200),
  /** Ids of the elements it owns (its canvas, its buttons). */
  owns: z.array(z.string()).default([]),
  /** What its controls do: action name (play, step, reset…) to the code that does it. */
  actions: z.record(z.string(), z.string()).default({}),
  /** The function that starts it, when it has one. */
  entry: z.string().optional()
})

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
  /** The slide element of an HTML deck (section.slide), drawn around the objects so the deck's CSS matches. Left out: a free slide, as always. */
  root: SlideRoot.optional(),
  /** The id of the frame (deck.frames) drawn around the root. */
  frame: z.string().optional(),
  components: z.array(Component),
  /** The clicks of the slide: beats[0] is click 1. What shows before the first click is the objects as they are, minus those that enter later. */
  beats: z.array(Beat).default([]),
  /** What plays when the slide opens, and when objects are clicked in the show (spec A3). */
  triggers: z.array(Trigger).optional(),
  /** The animation modules used on this slide (spec A4). Their animations are items of its beats and triggers. */
  uses: z.array(ModuleUse).optional()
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
  /** The CSS of an imported HTML deck. With it (or with any slide root), slides are drawn with the HTML renderer. */
  styles: DeckStyles.optional(),
  /** The frames slides are drawn in (spec I 3.4). */
  frames: z.array(Frame).optional(),
  /** The deck's own fonts. */
  fonts: z.array(DeckFont).optional(),
  /** Scripts kept from an imported deck (spec I 7). With any, the slide show draws the deck in a sandboxed frame where they run. */
  code: z.array(DeckCode).optional(),
  /** Pieces of the deck code that drive canvases (spec I 7.2). */
  modules: z.array(CodeModule).optional(),
  /** Ids the deck's code uses that the import removed from the frame (#prev, #progress): they get hidden placeholders in the show. */
  codeStubs: z.array(z.string()).optional(),
  slides: z.array(Slide).min(1),
  /** Clips people made themselves, used by id from any slide ("linked": changing one changes every use). */
  clips: z.array(CustomClip).default([]),
  /** Curves saved by name ("My curves"). */
  eases: z.array(SavedEase).default([]),
  /**
   * Animation modules of the presentation's own (spec A4), used by id from any slide. Not called `modules`:
   * that name already holds the pieces of an imported deck's code (CodeModule).
   */
  moduleDefs: z.array(ModuleDef).optional()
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
export type HtmlComponent = z.infer<typeof HtmlComponent>
export type VectorComponent = z.infer<typeof VectorComponent>
export type TableComponent = z.infer<typeof TableComponent>
export type CanvasComponent = z.infer<typeof CanvasComponent>
export type DeckCode = z.infer<typeof DeckCode>
export type CodeModule = z.infer<typeof CodeModule>
export type SlideRoot = z.infer<typeof SlideRoot>
export type Frame = z.infer<typeof Frame>
export type Shadow = z.infer<typeof Shadow>
export type Stroke = ShapeComponent['props']['stroke']
export type Crop = ImageComponent['props']['crop']
export type ClipUse = z.infer<typeof ClipUse>
export type CustomClip = z.infer<typeof CustomClip>
export type SavedEase = z.infer<typeof SavedEase>
export type Beat = z.infer<typeof Beat>
export type Trigger = z.infer<typeof Trigger>
export type OpenTrigger = z.infer<typeof OpenTrigger>
export type ClickTrigger = z.infer<typeof ClickTrigger>
export type ModulePart = z.infer<typeof ModulePart>
export type ModuleStart = z.infer<typeof ModuleStart>
export type ModuleDef = z.infer<typeof ModuleDef>
export type ModuleKnob = z.infer<typeof ModuleKnob>
export type ModuleUse = z.infer<typeof ModuleUse>
export type Slide = z.infer<typeof Slide>
export type Deck = z.infer<typeof Deck>

/** Ids of these objects and of everything inside their groups. */
export function allIds(components: Component[]): string[] {
  return components.flatMap((c) => (c.type === 'group' ? [c.id, ...allIds(c.children)] : [c.id]))
}

/**
 * Before clicks were lists of clips, every object had a `step` number: the click on which it appeared.
 * Each object with step n > 0 gets an "appear" item on click n, with empty clicks in between where no
 * object used a number. Only top-level objects count: a group appeared as one, and still does.
 */
function stepsToBeats(raw: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(raw['slides'])) return raw
  const slides = (raw['slides'] as unknown[]).map((s) => {
    if (typeof s !== 'object' || s === null || Array.isArray((s as Record<string, unknown>)['beats'])) return s
    const slide = s as Record<string, unknown>
    const comps = Array.isArray(slide['components']) ? (slide['components'] as Record<string, unknown>[]) : []
    const beats: { id: string; items: { id: string; target: string; clip: string; at: number }[] }[] = []
    for (const c of comps) {
      const n = typeof c?.['step'] === 'number' && Number.isInteger(c['step']) ? (c['step'] as number) : 0
      if (n <= 0 || typeof c['id'] !== 'string') continue
      while (beats.length < n) beats.push({ id: `${String(slide['id'])}-click-${beats.length + 1}`, items: [] })
      beats[n - 1]!.items.push({ id: `${c['id']}-appear`, target: c['id'], clip: 'appear', at: 0 })
    }
    return { ...slide, beats }
  })
  return { ...raw, slides }
}

/**
 * `kind` says why a file was refused: 'json' it is not JSON at all (cut off, empty, overwritten), 'newer' it was made by
 * a newer SciStage, 'format' it is JSON but not a presentation this version can read.
 */
export type ParseResult = { ok: true; deck: Deck } | { ok: false; error: string; kind: 'json' | 'newer' | 'format' }

/** Validate untrusted JSON text (a project file, or output from a coding agent). */
export function parseDeck(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, kind: 'json', error: `Not valid JSON: ${(e as Error).message}` }
  }
  // Older formats are brought up to date first.
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const v = (raw as Record<string, unknown>)['schemaVersion']
    if (typeof v === 'number' && v > SCHEMA_VERSION) return { ok: false, kind: 'newer', error: `This presentation was made with a newer SciStage (format ${v}). Update SciStage to open it.` }
    // Each step brings a file one format further, in order: sections and footer (3), then clicks as lists of clips (6).
    // 6 to 7 (deck code, spec I3) adds only optional fields; the number went up so that an older SciStage refuses a
    // deck with code instead of opening it and autosaving it without the code.
    // Format 9 (clips and curves of your own, curved paths) only added fields that may be left out.
    // Format 5 (HTML decks) only added optional fields to 3 and still had `step` numbers, and 4 was never used,
    // so the step to clicks runs for every file below 6.
    // Above 6 every format only adds optional fields or allows more (8: nested targets, spec I 8; 7: deck code, I3; triggers, spec A3; 11: animation modules, spec A4; 12: a use's except list and knob shownWhen, A4b, among them): the number
    // goes up so that an older SciStage refuses such a file instead of opening it and autosaving it without them.
    if (typeof v === 'number' && v >= 1 && v < SCHEMA_VERSION) {
      let r = raw as Record<string, unknown>
      if (v < 3) r = migrateTo3(r)
      if (v < BEATS_FORMAT) r = stepsToBeats(r)
      raw = { ...r, schemaVersion: SCHEMA_VERSION }
    }
  }
  const result = Deck.safeParse(raw)
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')
    return { ok: false, kind: 'format', error: `Project file does not match the SciStage format:\n${issues}` }
  }
  const ids = new Set<string>()
  for (const s of result.data.slides) {
    for (const key of [s.id, ...allIds(s.components)]) {
      if (ids.has(key)) return { ok: false, kind: 'format', error: `Duplicate id "${key}"` }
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

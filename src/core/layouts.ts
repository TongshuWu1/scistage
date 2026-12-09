import { isEmpty } from './richtext'
import { SLIDE_LAYOUTS, type Component, type Slide } from './schema'
import { themeRef } from './theme'

// Slide layouts: where a slide's title and text boxes go. Each box made from a layout remembers its
// part ("role"), so a slide's layout can be changed later and its text moves along.

export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]
export type Role = 'title' | 'subtitle' | 'body' | 'body2'
type TextBox = Extract<Component, { type: 'text' }>

export interface Placeholder {
  role: Role
  /** On a 1920 × 1080 slide. Other slide sizes scale it. */
  box: { x: number; y: number; w: number; h: number }
  fontSize: number
  heading?: boolean
  muted?: boolean
  align?: 'left' | 'center'
  valign?: 'top' | 'bottom'
}

const TITLE: Placeholder = { role: 'title', box: { x: 120, y: 80, w: 1680, h: 110 }, fontSize: 60, heading: true }

export const LAYOUTS: { id: SlideLayout; name: string; placeholders: Placeholder[] }[] = [
  {
    id: 'title',
    name: 'Title slide',
    placeholders: [
      { role: 'title', box: { x: 160, y: 360, w: 1600, h: 150 }, fontSize: 84, heading: true, align: 'center' },
      { role: 'subtitle', box: { x: 160, y: 540, w: 1600, h: 80 }, fontSize: 40, muted: true, align: 'center' }
    ]
  },
  { id: 'content', name: 'Title and content', placeholders: [TITLE, { role: 'body', box: { x: 120, y: 240, w: 1680, h: 700 }, fontSize: 40 }] },
  {
    id: 'two',
    name: 'Two columns',
    placeholders: [TITLE, { role: 'body', box: { x: 120, y: 240, w: 810, h: 700 }, fontSize: 40 }, { role: 'body2', box: { x: 990, y: 240, w: 810, h: 700 }, fontSize: 40 }]
  },
  {
    id: 'section',
    name: 'Section header',
    placeholders: [
      { role: 'title', box: { x: 120, y: 560, w: 1680, h: 180 }, fontSize: 84, heading: true, valign: 'bottom' },
      { role: 'subtitle', box: { x: 120, y: 770, w: 1680, h: 80 }, fontSize: 40, muted: true }
    ]
  },
  { id: 'titleOnly', name: 'Title only', placeholders: [TITLE] },
  { id: 'blank', name: 'Blank', placeholders: [] }
]

export const layoutName = (id: SlideLayout): string => LAYOUTS.find((l) => l.id === id)!.name

export interface Canvas {
  width: number
  height: number
}
const FULL: Canvas = { width: 1920, height: 1080 }

/** A layout's boxes on a slide of this size. */
export function placeholdersOf(layout: SlideLayout, canvas: Canvas = FULL): Placeholder[] {
  const sx = canvas.width / FULL.width
  const sy = canvas.height / FULL.height
  const list = LAYOUTS.find((l) => l.id === layout)!.placeholders
  if (sx === 1 && sy === 1) return list
  return list.map((p) => ({
    ...p,
    box: { x: Math.round(p.box.x * sx), y: Math.round(p.box.y * sy), w: Math.round(p.box.w * sx), h: Math.round(p.box.h * sy) },
    // Text grows and shrinks with the smaller side, so it fits a narrower or lower slide.
    fontSize: Math.max(8, Math.round(p.fontSize * Math.min(sx, sy)))
  }))
}

/** Is box `b` at slot `a`, within 1 px (rounding, a nudge back)? A box whose height follows its text is compared without its height. */
const atSlot = (a: Placeholder['box'], b: Placeholder['box'], grows: boolean): boolean =>
  Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && (grows || Math.abs(a.h - b.h) <= 1)

/** The look a layout gives one of its parts. */
function styleOf(p: Placeholder): Pick<TextBox['props'], 'fontSize' | 'bold' | 'weight' | 'font' | 'color' | 'align' | 'valign'> {
  return {
    fontSize: p.fontSize,
    // Titles are semibold (600), as the guide tells Claude to make them; bold is too heavy for a title.
    bold: false,
    ...(p.heading ? { weight: 600 } : {}),
    // Titles use the theme's heading font and colour.
    font: p.heading ? 'heading' : 'sans',
    color: themeRef(p.heading ? 'heading' : p.muted ? 'muted' : 'text'),
    align: p.align ?? 'left',
    valign: p.valign ?? 'top'
  }
}

/** An empty text box for one part of a layout. Empty boxes show a "double-click to add" hint in the editor. */
function placeholderBox(id: string, p: Placeholder): TextBox {
  return {
    id,
    type: 'text',
    layout: { ...p.box },
    rotation: 0,
    locked: false,
    hidden: false,
    role: p.role,
    props: {
      padding: { t: 0, r: 0, b: 0, l: 0 },
      shadow: null,
      // A body part starts as a bulleted list (W18.2): what most first slides hold. Empty, so it still shows its hint.
      content: p.role === 'body' || p.role === 'body2' ? [{ type: 'p', list: 'bullet', level: 0, runs: [] }] : [],
      // Placeholders shrink their text rather than let it run out of the box.
      autofit: 'shrink',
      reveal: 'all',
      italic: false,
      ...styleOf(p)
    }
  }
}

/** The empty boxes of a layout, for a new slide. */
export function layoutComponents(layout: SlideLayout, idFor: (prefix: string) => string, canvas: Canvas = FULL): Component[] {
  return placeholdersOf(layout, canvas).map((p) => placeholderBox(idFor('text'), p))
}

/**
 * Change a slide's layout (W17.1). Only the slide's layout parts move; text is never deleted:
 * - a text box that has a part of the new layout moves to that part's place, but only if it still sits where some
 *   layout put it (its box is that part's place in a layout). A box moved or resized by hand keeps its place. If its
 *   look is still one that a layout gives that part (size, bold, weight, font, colour, alignment all untouched), it
 *   takes the new layout's look for that part; once the person changed any of them, the box keeps its own look;
 * - parts the slide lacks are added as empty boxes, except over a part the person placed by hand (then the slide lacks it);
 * - boxes whose part the new layout lacks are removed when empty, and stay where they are when they hold text;
 * - objects that have no part are not touched. Parts are never guessed from where a box is or how it looks.
 * So A, then B, then A gives A's places back, and Blank moves nothing. When two boxes have the same part (after a
 * copy), the first one is the part and the other is left alone.
 */
export function applyLayout(slide: Slide, layout: SlideLayout, idFor: (prefix: string) => string, canvas: Canvas = FULL): Slide {
  const wanted = placeholdersOf(layout, canvas)
  const owner = new Map<Role, string>()
  for (const c of slide.components) if (c.type === 'text' && c.role && !owner.has(c.role)) owner.set(c.role, c.id)

  // Every look a layout gives a part. A box counts as untouched when its look is one of them: not only the
  // look of the slide's last layout, because a box may have sat out a layout that had no place for it.
  // Titles made before titles were semibold had bold: true and no weight; that look counts as a layout's too.
  const slots = LAYOUTS.flatMap((l) => placeholdersOf(l.id, canvas))
  const known = slots.flatMap((p) => (p.heading ? [styleOf(p), { ...styleOf(p), bold: true, weight: undefined }] : [styleOf(p)]).map((look) => ({ role: p.role, look })))
  const kept = slide.components.flatMap((c): Component[] => {
    if (c.type !== 'text' || !c.role) return [c]
    const place = wanted.find((p) => p.role === c.role)
    if (place) {
      if (owner.get(c.role) !== c.id) return [c]
      const untouched = known.some((p) => p.role === c.role && Object.entries(p.look).every(([k, v]) => c.props[k as keyof TextBox['props']] === v))
      // Where some layout put this part: anywhere else, the person placed it, and it stays.
      const grows = c.props.autofit === 'grow'
      const placed = slots.some((p) => p.role === c.role && atSlot(p.box, c.layout, grows))
      // A box whose height follows its text keeps its height: the text sets it again when it is next drawn or edited.
      const box = !placed ? c.layout : grows ? { ...place.box, h: c.layout.h } : { ...place.box }
      return [{ ...c, layout: box, props: untouched ? { ...c.props, ...styleOf(place) } : c.props }]
    }
    return isEmpty(c.props.content) ? [] : [c]
  })
  // A missing part is not added over a part the person placed by hand (audit P1 on PR 104): the slide then lacks it.
  const byHand = kept.filter((c) => c.type === 'text' && c.role && !slots.some((p) => p.role === c.role && atSlot(p.box, c.layout, c.props.autofit === 'grow')))
  const overlaps = (a: Placeholder['box'], b: Placeholder['box']): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const added = wanted
    .filter((p) => !owner.has(p.role) && !byHand.some((c) => 'layout' in c && overlaps(p.box, c.layout)))
    .map((p) => placeholderBox(idFor('text'), p))
  return { ...slide, layout, components: [...kept, ...added] }
}

/** The words of a slide's title, if it has a box with that part. */
export function slideTitle(slide: Slide): string | null {
  const t = slide.components.find((c) => c.type === 'text' && c.role === 'title')
  if (!t || t.type !== 'text') return null
  const words = t.props.content.map((p) => p.runs.map((r) => ('math' in r ? r.math : r.text)).join('')).join(' ').trim()
  return words === '' ? null : words
}

type Box = { x: number; y: number; w: number; h: number }

/** A picture or video of this natural size, as large as fits in `area` without growing past its own size, centred there. */
function fitIn(natural: { width: number; height: number }, area: Box): Box {
  const nw = natural.width > 0 ? natural.width : 16
  const nh = natural.height > 0 ? natural.height : 9
  const scale = Math.min(area.w / nw, area.h / nh, 1)
  const w = Math.max(20, Math.round(nw * scale))
  const h = Math.max(20, Math.round(nh * scale))
  return { x: Math.round(area.x + (area.w - w) / 2), y: Math.round(area.y + (area.h - h) / 2), w, h }
}

/**
 * Where inserted pictures and videos go on a slide (W18.3), shared by Insert and by Claude's add_image/add_video
 * without a box. Each file in turn takes the next EMPTY body part of the slide (body, then body2): it is fitted
 * inside that box with its own shape, centred, and the empty part goes (`takes` names it). The rest are at most
 * 80 % of the slide's width and 60 % of its height, centred in the room under the title (or on the slide, without
 * one). Only parts lying directly on the slide count, not ones inside groups, hidden or locked.
 */
export function mediaPlaces(slide: Slide, sizes: { width: number; height: number }[], canvas: Canvas): { box: Box; takes: string | null }[] {
  const empty = (['body', 'body2'] as const).flatMap((role) => {
    const c = slide.components.find((x) => x.type === 'text' && x.role === role)
    return c?.type === 'text' && !c.hidden && !c.locked && isEmpty(c.props.content) ? [c] : []
  })
  const title = slide.components.find((x) => x.type === 'text' && x.role === 'title' && !x.hidden)
  const top = title && 'layout' in title ? Math.min(canvas.height * 0.5, title.layout.y + title.layout.h) : 0
  const maxW = canvas.width * 0.8
  const maxH = canvas.height * 0.6
  const room = canvas.height - top
  const below: Box = { x: (canvas.width - maxW) / 2, y: top + Math.max(0, (room - maxH) / 2), w: maxW, h: Math.min(maxH, room) }
  return sizes.map((size, i) => {
    const part = empty[i]
    return part ? { box: fitIn(size, part.layout), takes: part.id } : { box: fitIn(size, below), takes: null }
  })
}

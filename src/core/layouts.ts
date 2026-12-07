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
      content: [],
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
 * Change a slide's layout. Text is never deleted:
 * - a text box that has a part of the new layout moves to that part's place and keeps its text. If its look is
 *   still one that a layout gives that part (size, bold, weight, font, colour, alignment all untouched), it takes the new
 *   layout's look for that part; once the person changed any of them, the box keeps its own look;
 * - parts the slide lacks are added as empty boxes;
 * - boxes whose part the new layout lacks are removed when empty, and stay where they are when they hold text;
 * - objects that have no part are not touched. Parts are never guessed from where a box is or how it looks.
 * When two boxes have the same part (after a copy), the first one is the part and the other is left alone.
 */
export function applyLayout(slide: Slide, layout: SlideLayout, idFor: (prefix: string) => string, canvas: Canvas = FULL): Slide {
  const wanted = placeholdersOf(layout, canvas)
  const owner = new Map<Role, string>()
  for (const c of slide.components) if (c.type === 'text' && c.role && !owner.has(c.role)) owner.set(c.role, c.id)

  // Every look a layout gives a part. A box counts as untouched when its look is one of them: not only the
  // look of the slide's last layout, because a box may have sat out a layout that had no place for it.
  // Titles made before titles were semibold had bold: true and no weight; that look counts as a layout's too.
  const known = LAYOUTS.flatMap((l) => placeholdersOf(l.id, canvas)).flatMap((p) => (p.heading ? [styleOf(p), { ...styleOf(p), bold: true, weight: undefined }] : [styleOf(p)]).map((look) => ({ role: p.role, look })))
  const kept = slide.components.flatMap((c): Component[] => {
    if (c.type !== 'text' || !c.role) return [c]
    const place = wanted.find((p) => p.role === c.role)
    if (place) {
      if (owner.get(c.role) !== c.id) return [c]
      const untouched = known.some((p) => p.role === c.role && Object.entries(p.look).every(([k, v]) => c.props[k as keyof TextBox['props']] === v))
      return [{ ...c, layout: { ...place.box }, props: untouched ? { ...c.props, ...styleOf(place) } : c.props }]
    }
    return isEmpty(c.props.content) ? [] : [c]
  })
  const added = wanted.filter((p) => !owner.has(p.role)).map((p) => placeholderBox(idFor('text'), p))
  return { ...slide, layout, components: [...kept, ...added] }
}

/** The words of a slide's title, if it has a box with that part. */
export function slideTitle(slide: Slide): string | null {
  const t = slide.components.find((c) => c.type === 'text' && c.role === 'title')
  if (!t || t.type !== 'text') return null
  const words = t.props.content.map((p) => p.runs.map((r) => ('math' in r ? r.math : r.text)).join('')).join(' ').trim()
  return words === '' ? null : words
}

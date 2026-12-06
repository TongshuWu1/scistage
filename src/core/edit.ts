import { Component as ComponentSchema, type Component, type Deck, type Layout, type Slide } from './schema'
import { boundsOf, moveBy, setBounds } from './geometry'
import { layoutComponents, type SlideLayout } from './sample'

/** Pure editing helpers: each returns a new deck and never mutates the input. */

function usedIds(deck: Deck): Set<string> {
  return new Set(deck.slides.flatMap((s) => [s.id, ...s.components.map((c) => c.id)]))
}

/** Returns a function that hands out ids not used in the deck (and not handed out before). */
function idMaker(deck: Deck): (prefix: string) => string {
  const used = usedIds(deck)
  return (prefix) => {
    let n = 1
    while (used.has(`${prefix}-${n}`)) n++
    const id = `${prefix}-${n}`
    used.add(id)
    return id
  }
}

export function newId(prefix: string, deck: Deck): string {
  return idMaker(deck)(prefix)
}

function mapSlide(deck: Deck, slideId: string, fn: (s: Slide) => Slide): Deck {
  return { ...deck, slides: deck.slides.map((s) => (s.id === slideId ? fn(s) : s)) }
}

const PREFIX: Record<Component['type'], string> = { text: 'text', latex: 'eq', image: 'image', video: 'video' }
const prefixOf = (c: Component): string => PREFIX[c.type]

/** Move a position diagonally until it is not exactly on top of an existing object. */
function cascade(existing: Component[], x: number, y: number): { x: number; y: number } {
  while (existing.some((c) => boundsOf(c).x === x && boundsOf(c).y === y)) {
    x += 40
    y += 40
  }
  return { x, y }
}

export function updateComponent(deck: Deck, slideId: string, comp: Component): Deck {
  return mapSlide(deck, slideId, (s) => ({
    ...s,
    components: s.components.map((c) => (c.id === comp.id ? comp : c))
  }))
}

export function setLayout(deck: Deck, slideId: string, compId: string, layout: Layout): Deck {
  return mapSlide(deck, slideId, (s) => ({
    ...s,
    components: s.components.map((c) => (c.id === compId ? setBounds(c, layout) : c))
  }))
}

export function addComponent(deck: Deck, slideId: string, type: 'text' | 'latex'): { deck: Deck; id: string } {
  const id = newId(type === 'latex' ? 'eq' : 'text', deck)
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const comp: Component =
    type === 'latex'
      ? {
          id,
          type: 'latex',
          layout: { ...cascade(existing, 460, 440), w: 1000, h: 200 },
          step: 0,
          props: { latex: 'E = mc^2', fontSize: 72, color: '#1b1f24' }
        }
      : {
          id,
          type: 'text',
          layout: { ...cascade(existing, 460, 480), w: 1000, h: 120 },
          step: 0,
          props: { text: '', fontSize: 40, bold: false, italic: false, font: 'sans', color: '#1b1f24', align: 'left' }
        }
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, comp] })), id }
}

/** Add an image or video that is already in the asset store. Other properties get the format's defaults. */
export function addMedia(deck: Deck, slideId: string, kind: 'image' | 'video', src: string, layout: Layout): { deck: Deck; id: string } {
  const id = newId(kind, deck)
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const comp = ComponentSchema.parse({ id, type: kind, layout: { ...layout, ...cascade(existing, layout.x, layout.y) }, props: { src } })
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, comp] })), id }
}

/** Insert a copy of a component (used by duplicate and paste). */
export function pasteComponent(deck: Deck, slideId: string, source: Component): { deck: Deck; id: string } {
  const id = newId(prefixOf(source), deck)
  const existing = deck.slides.find((s) => s.id === slideId)?.components ?? []
  const b = boundsOf(source)
  const pos = cascade(existing, b.x, b.y)
  const copy = { ...moveBy(source, pos.x - b.x, pos.y - b.y), id } as Component
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, copy] })), id }
}

export function removeComponent(deck: Deck, slideId: string, compId: string): Deck {
  return mapSlide(deck, slideId, (s) => ({ ...s, components: s.components.filter((c) => c.id !== compId) }))
}

/** Later components are drawn on top, so order in the array is the stacking order. */
export function reorderComponent(deck: Deck, slideId: string, compId: string, to: 'front' | 'back'): Deck {
  return mapSlide(deck, slideId, (s) => {
    const comp = s.components.find((c) => c.id === compId)
    if (!comp) return s
    const rest = s.components.filter((c) => c.id !== compId)
    return { ...s, components: to === 'front' ? [...rest, comp] : [comp, ...rest] }
  })
}

export function addSlide(deck: Deck, afterIndex: number, layout: SlideLayout = 'content'): { deck: Deck; index: number } {
  const make = idMaker(deck)
  const slide: Slide = { id: make('slide'), components: layoutComponents(layout, make) }
  const slides = [...deck.slides]
  slides.splice(afterIndex + 1, 0, slide)
  return { deck: { ...deck, slides }, index: afterIndex + 1 }
}

export function duplicateSlide(deck: Deck, index: number): { deck: Deck; index: number } {
  const source = deck.slides[index]
  if (!source) return { deck, index }
  const make = idMaker(deck)
  const copy: Slide = {
    id: make('slide'),
    components: source.components.map((c) => ({ ...c, id: make(prefixOf(c)) }) as Component)
  }
  const slides = [...deck.slides]
  slides.splice(index + 1, 0, copy)
  return { deck: { ...deck, slides }, index: index + 1 }
}

export function moveSlide(deck: Deck, from: number, to: number): { deck: Deck; index: number } {
  if (from === to || from < 0 || to < 0 || from >= deck.slides.length || to >= deck.slides.length) return { deck, index: from }
  const slides = [...deck.slides]
  const [s] = slides.splice(from, 1)
  slides.splice(to, 0, s!)
  return { deck: { ...deck, slides }, index: to }
}

export function removeSlide(deck: Deck, index: number): Deck {
  if (deck.slides.length <= 1) return deck
  return { ...deck, slides: deck.slides.filter((_, i) => i !== index) }
}

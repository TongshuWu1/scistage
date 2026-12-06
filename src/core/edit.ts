import type { Component, Deck, Slide } from './schema'

/** Pure editing helpers: each returns a new deck and never mutates the input. */

export function newId(prefix: string, deck: Deck): string {
  const used = new Set(deck.slides.flatMap((s) => [s.id, ...s.components.map((c) => c.id)]))
  let n = 1
  while (used.has(`${prefix}-${n}`)) n++
  return `${prefix}-${n}`
}

function mapSlide(deck: Deck, slideId: string, fn: (s: Slide) => Slide): Deck {
  return { ...deck, slides: deck.slides.map((s) => (s.id === slideId ? fn(s) : s)) }
}

export function updateComponent(deck: Deck, slideId: string, comp: Component): Deck {
  return mapSlide(deck, slideId, (s) => ({
    ...s,
    components: s.components.map((c) => (c.id === comp.id ? comp : c))
  }))
}

export function addComponent(deck: Deck, slideId: string, type: Component['type']): { deck: Deck; id: string } {
  const id = newId(type === 'latex' ? 'eq' : 'text', deck)
  const comp: Component =
    type === 'latex'
      ? {
          id,
          type: 'latex',
          layout: { x: 160, y: 420, w: 1600, h: 160 },
          step: 0,
          props: { latex: 'E = mc^2', fontSize: 64, color: '#1f2328' }
        }
      : {
          id,
          type: 'text',
          layout: { x: 160, y: 420, w: 1600, h: 120 },
          step: 0,
          props: { text: 'New text', fontSize: 40, bold: false, color: '#1f2328', align: 'left' }
        }
  return { deck: mapSlide(deck, slideId, (s) => ({ ...s, components: [...s.components, comp] })), id }
}

export function removeComponent(deck: Deck, slideId: string, compId: string): Deck {
  return mapSlide(deck, slideId, (s) => ({ ...s, components: s.components.filter((c) => c.id !== compId) }))
}

export function addSlide(deck: Deck, afterIndex: number): { deck: Deck; index: number } {
  const slide: Slide = { id: newId('slide', deck), components: [] }
  const slides = [...deck.slides]
  slides.splice(afterIndex + 1, 0, slide)
  return { deck: { ...deck, slides }, index: afterIndex + 1 }
}

export function removeSlide(deck: Deck, index: number): Deck {
  if (deck.slides.length <= 1) return deck
  return { ...deck, slides: deck.slides.filter((_, i) => i !== index) }
}

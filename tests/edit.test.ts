import { describe, expect, it } from 'vitest'
import { addComponent, addSlide, removeComponent, removeSlide, updateComponent } from '@core/edit'
import { parseDeck, serializeDeck } from '@core/schema'
import { sampleDeck } from '@core/sample'

describe('edit helpers', () => {
  it('never mutate the input deck', () => {
    const before = serializeDeck(sampleDeck)
    const { deck } = addComponent(sampleDeck, 'slide-1', 'latex')
    removeComponent(deck, 'slide-1', 'eq-1')
    addSlide(deck, 0)
    expect(serializeDeck(sampleDeck)).toBe(before)
  })

  it('produce decks that still validate, with unique ids', () => {
    let d = sampleDeck
    for (let i = 0; i < 3; i++) {
      d = addComponent(d, 'slide-1', 'latex').deck
      d = addComponent(d, 'slide-1', 'text').deck
      d = addSlide(d, 0).deck
    }
    expect(parseDeck(serializeDeck(d)).ok).toBe(true)
  })

  it('does not stack new objects exactly on top of each other', () => {
    const a = addComponent(sampleDeck, 'slide-1', 'text')
    const b = addComponent(a.deck, 'slide-1', 'text')
    const find = (id: string) => b.deck.slides[0]!.components.find((c) => c.id === id)!.layout
    expect(find(a.id)).not.toEqual(find(b.id))
  })

  it('updates one component by id', () => {
    const eq = sampleDeck.slides[0]!.components.find((c) => c.id === 'eq-1')!
    const d = updateComponent(sampleDeck, 'slide-1', { ...eq, step: 5 })
    expect(d.slides[0]!.components.find((c) => c.id === 'eq-1')!.step).toBe(5)
  })

  it('keeps at least one slide', () => {
    expect(removeSlide(sampleDeck, 0).slides).toHaveLength(1)
  })
})

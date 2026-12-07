import { describe, expect, it } from 'vitest'
import {
  addComponent,
  addMedia,
  addSlide,
  duplicateSlide,
  moveSlide,
  pasteComponent,
  removeComponent,
  removeSlide,
  reorderComponent,
  setLayout,
  updateComponent
} from '@core/edit'
import { parseDeck, serializeDeck } from '@core/schema'
import { boundsOf, setBounds } from '@core/geometry'
import { fixture as sampleDeck } from './fixture'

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
    const find = (id: string) => boundsOf(b.deck.slides[0]!.components.find((c) => c.id === id)!)
    expect(find(a.id)).not.toEqual(find(b.id))
  })

  it('updates one component by id', () => {
    const eq = sampleDeck.slides[0]!.components.find((c) => c.id === 'eq-1')!
    const d = updateComponent(sampleDeck, 'slide-1', { ...eq, name: 'Energy' })
    expect(d.slides[0]!.components.find((c) => c.id === 'eq-1')!.name).toBe('Energy')
  })

  it('keeps at least one slide', () => {
    expect(removeSlide(sampleDeck, 0).slides).toHaveLength(1)
  })

  it('pastes a copy with a new id, offset from the original', () => {
    const eq = sampleDeck.slides[0]!.components[1]!
    const r = pasteComponent(sampleDeck, 'slide-1', eq)
    const copy = r.deck.slides[0]!.components.find((c) => c.id === r.id)!
    expect(copy.id).not.toBe(eq.id)
    expect(boundsOf(copy)).not.toEqual(boundsOf(eq))
    expect({ ...setBounds(copy, boundsOf(eq)), id: eq.id }).toEqual(eq)
  })

  it('reorders stacking: front is last, back is first', () => {
    const ids = (d: typeof sampleDeck) => d.slides[0]!.components.map((c) => c.id)
    expect(ids(reorderComponent(sampleDeck, 'slide-1', 'title-1', 'front'))).toEqual(['eq-1', 'note-1', 'title-1'])
    expect(ids(reorderComponent(sampleDeck, 'slide-1', 'note-1', 'back'))).toEqual(['note-1', 'title-1', 'eq-1'])
  })

  it('sets a layout without touching other fields', () => {
    const d = setLayout(sampleDeck, 'slide-1', 'eq-1', { x: 1, y: 2, w: 3, h: 4 })
    const eq = d.slides[0]!.components[1]!
    expect(boundsOf(eq)).toEqual({ x: 1, y: 2, w: 3, h: 4 })
    expect(eq.type).toBe('latex')
  })

  it('duplicates a slide with fresh ids and the same content', () => {
    const r = duplicateSlide(sampleDeck, 0)
    expect(r.index).toBe(1)
    expect(r.deck.slides).toHaveLength(2)
    const [a, b] = r.deck.slides
    expect(b!.components.map(boundsOf)).toEqual(a!.components.map(boundsOf))
    expect(parseDeck(serializeDeck(r.deck)).ok).toBe(true) // ids are unique
  })

  it('moves slides and ignores out-of-range moves', () => {
    const three = addSlide(addSlide(sampleDeck, 0, 'blank').deck, 1, 'blank').deck
    const ids = (d: typeof three) => d.slides.map((s) => s.id)
    const before = ids(three)
    expect(ids(moveSlide(three, 0, 2).deck)).toEqual([before[1], before[2], before[0]])
    expect(moveSlide(three, 0, -1).deck).toBe(three)
    expect(moveSlide(three, 2, 3).deck).toBe(three)
  })

  it('new slides from layouts validate and have unique ids', () => {
    let d = sampleDeck
    for (const layout of ['title', 'content', 'blank'] as const) d = addSlide(d, 0, layout).deck
    expect(parseDeck(serializeDeck(d)).ok).toBe(true)
  })
})

describe('addMedia', () => {
  it('adds an image with default properties and its own id prefix', () => {
    const r = addMedia(sampleDeck, 'slide-1', 'image', 'assets/3f9a1c2e-robot.png', { x: 10, y: 20, w: 300, h: 200 })
    const c = r.deck.slides[0]!.components.at(-1)!
    expect(r.id).toBe('image-1')
    expect(c.type).toBe('image')
    expect(boundsOf(c)).toEqual({ x: 10, y: 20, w: 300, h: 200 })
    expect(c.type === 'image' && c.props.fit).toBe('cover')
    expect(sampleDeck.slides[0]!.components).toHaveLength(3)
  })

  it('offsets a second copy placed at the same spot, and copies keep the media prefix', () => {
    const a = addMedia(sampleDeck, 'slide-1', 'video', 'assets/aaaaaaaa-run.mp4', { x: 10, y: 20, w: 300, h: 200 })
    const b = addMedia(a.deck, 'slide-1', 'video', 'assets/aaaaaaaa-run.mp4', { x: 10, y: 20, w: 300, h: 200 })
    expect(b.id).toBe('video-2')
    expect(boundsOf(b.deck.slides[0]!.components.at(-1)!)).toMatchObject({ x: 50, y: 60 })
    const pasted = pasteComponent(b.deck, 'slide-1', b.deck.slides[0]!.components.at(-1)!)
    expect(pasted.id).toBe('video-3')
  })
})

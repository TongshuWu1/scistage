import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { appearsOn, clickCount } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, type Deck } from '@core/schema'

// "First animation" R1 (audit of PR 105): with a list whose paragraphs come one by one, "a new click at the end"
// is the click after the last one the slide really has, not after its stored clicks.

const p = (text: string) => ({ type: 'p', runs: [{ text }] })
function deck(): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      title: 'R1',
      slides: [
        {
          id: 's',
          components: [
            { id: 'title', type: 'text', role: 'title', layout: { x: 100, y: 40, w: 1700, h: 120 }, props: { content: [p('Title')] } },
            { id: 'list', type: 'text', layout: { x: 100, y: 300, w: 1000, h: 400 }, props: { reveal: 'paragraphs', content: [p('One'), p('Two'), p('Three')] } }
          ],
          beats: [{ id: 'k1', items: [{ id: 'list-in', target: 'list', clip: 'appear', at: 0 }] }]
        }
      ]
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (d: Deck, id: string, params: unknown) => {
  const r = runCommand(d, id, params)
  if (!r.ok) throw new Error(r.error)
  return r
}

describe('Add click counts the clicks of a one-by-one list', () => {
  it('three bullets one by one: the slide has 3 clicks; a new click is click 4, empty', () => {
    const d = deck()
    expect(clickCount(d.slides[0]!)).toBe(3)
    const r = run(d, 'beats.insert', { slideId: 's' })
    expect(r.result).toEqual({ click: 4 })
    const s = r.deck.slides[0]!
    expect(clickCount(s)).toBe(4)
    expect(s.beats[3]!.items).toEqual([])
    // The list still takes clicks 1 to 3.
    expect(appearsOn(s, 'list')).toBe(1)
  })
  it('the title made to appear on "a new click" lands on click 4, after the bullets', () => {
    const r = run(deck(), 'motion.appearOn', { slideId: 's', ids: ['title'], click: clickCount(deck().slides[0]!) + 1 })
    const s = r.deck.slides[0]!
    expect(appearsOn(s, 'title')).toBe(4)
    expect(clickCount(s)).toBe(4)
  })
  it('a place inside the stored clicks still works, and one past the real last click is refused', () => {
    expect(run(deck(), 'beats.insert', { slideId: 's', at: 0 }).result).toEqual({ click: 1 })
    const bad = runCommand(deck(), 'beats.insert', { slideId: 's', at: 4 })
    expect(bad.ok ? 'ok' : bad.error).toMatch(/has 3 clicks, so a new one can be put at 0 to 3/)
  })
})

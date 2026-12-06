import { parseDeck, type Deck } from '@core/schema'

/** A small deck used by the tests, independent of the example deck shipped in the app. */
const raw = {
  schemaVersion: 1,
  title: 'Fixture',
  slides: [
    {
      id: 'slide-1',
      components: [
        { id: 'title-1', type: 'text', layout: { x: 120, y: 100, w: 1680, h: 120 }, step: 0, props: { text: 'Title', fontSize: 72, bold: true } },
        { id: 'eq-1', type: 'latex', layout: { x: 120, y: 340, w: 1680, h: 260 }, step: 1, props: { latex: 'a^2+b^2=c^2' } },
        { id: 'note-1', type: 'text', layout: { x: 120, y: 660, w: 1680, h: 200 }, step: 2, props: { text: 'Note' } }
      ]
    }
  ]
}

const parsed = parseDeck(JSON.stringify(raw))
if (!parsed.ok) throw new Error(parsed.error)
export const fixture: Deck = parsed.deck

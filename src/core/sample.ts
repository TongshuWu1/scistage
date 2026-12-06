import { SCHEMA_VERSION, type Deck } from './schema'

/** Starter deck shown on first launch. */
export const sampleDeck: Deck = {
  schemaVersion: SCHEMA_VERSION,
  title: 'Drone-cable dynamics',
  canvas: { width: 1920, height: 1080 },
  slides: [
    {
      id: 'slide-1',
      components: [
        {
          id: 'title-1',
          type: 'text',
          layout: { x: 120, y: 100, w: 1680, h: 120 },
          step: 0,
          props: { text: 'Drone-cable system dynamics', fontSize: 72, bold: true, color: '#1f2328', align: 'left' }
        },
        {
          id: 'eq-1',
          type: 'latex',
          layout: { x: 120, y: 340, w: 1680, h: 260 },
          step: 1,
          props: { latex: 'M\\ddot{q} + C\\dot{q} + Kq = f', fontSize: 72, color: '#1f2328' }
        },
        {
          id: 'note-1',
          type: 'text',
          layout: { x: 120, y: 660, w: 1680, h: 200 },
          step: 2,
          props: {
            text: 'Click to reveal: the equation appears on step 1, this note on step 2.',
            fontSize: 40,
            bold: false,
            color: '#57606a',
            align: 'left'
          }
        }
      ]
    }
  ]
}

/** A new, empty project: one slide with a title placeholder. */
export function blankDeck(): Deck {
  return {
    schemaVersion: SCHEMA_VERSION,
    title: 'Untitled',
    canvas: { width: 1920, height: 1080 },
    slides: [
      {
        id: 'slide-1',
        components: [
          {
            id: 'text-1',
            type: 'text',
            layout: { x: 120, y: 100, w: 1680, h: 120 },
            step: 0,
            props: { text: 'Title', fontSize: 72, bold: true, color: '#1f2328', align: 'left' }
          }
        ]
      }
    ]
  }
}

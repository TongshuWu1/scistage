import { SCHEMA_VERSION, type Component, type Deck, type Slide } from './schema'
import type { RichText } from './richtext'
import { CLEAN_LIGHT, themeRef } from './theme'
import { DEFAULT_CONTROLS, DEFAULT_FOOTER } from './controls'
import { layoutComponents, type Role } from './layouts'

// New objects point at the theme, so switching themes restyles them.
const TEXT = themeRef('text')
const HEADING = themeRef('heading')
const MUTED = themeRef('muted')

type TextOpts = { role?: Role; fontSize?: number; heading?: boolean; italic?: boolean; color?: string; align?: 'left' | 'center' | 'right' }

/** One paragraph per line. A line starting with "- " is a bullet; **word** is bold. */
function rich(value: string): RichText {
  if (value === '') return []
  return value.split('\n').map((line) => {
    const bullet = line.startsWith('- ')
    const runs = (bullet ? line.slice(2) : line)
      .split('**')
      .map((text, i) => (i % 2 === 1 ? { text, bold: true } : { text }))
      .filter((r) => r.text !== '')
    return { type: 'p' as const, list: bullet ? ('bullet' as const) : null, level: 0, runs }
  })
}

function text(id: string, value: string, x: number, y: number, w: number, h: number, o: TextOpts = {}): Component {
  return {
    id,
    type: 'text',
    layout: { x, y, w, h },
    rotation: 0,
    locked: false,
    hidden: false,
    ...(o.role ? { role: o.role } : {}),
    props: {
      padding: { t: 0, r: 0, b: 0, l: 0 },
      shadow: null,
      reveal: 'all',
      content: rich(value),
      valign: 'top',
      // Placeholders of a slide layout shrink their text rather than let it run out of the box.
      autofit: value === '' ? 'shrink' : 'none',
      fontSize: o.fontSize ?? 40,
      bold: o.heading ?? false,
      italic: o.italic ?? false,
      // Titles use the theme's heading font and colour.
      font: o.heading ? 'heading' : 'sans',
      color: o.color ?? (o.heading ? HEADING : TEXT),
      align: o.align ?? 'left'
    }
  }
}

/** Example deck shown on first launch. */
export const sampleDeck: Deck = {
  schemaVersion: SCHEMA_VERSION,
  title: 'Example presentation',
  canvas: { width: 1920, height: 1080 },
  footer: { ...DEFAULT_FOOTER },
  controls: DEFAULT_CONTROLS,
  theme: CLEAN_LIGHT,
  slides: [
    {
      id: 'slide-1',
      background: { kind: 'theme' },
      notes: '',
      layout: 'title',
      // A title slide carries no footer, as in PowerPoint.
      showFooter: false,
      components: [
        text('text-1', 'Dynamics of a drone–cable system', 160, 360, 1600, 150, { role: 'title', fontSize: 84, heading: true, align: 'center' }),
        // Off its slot (y 540) on purpose: it leaves room for the date line under it. It stays put when the layout changes.
        text('text-2', 'Author Name · Institution', 160, 520, 1600, 80, { role: 'subtitle', fontSize: 40, color: MUTED, align: 'center' }),
        text('text-3', 'Group meeting, 2026', 160, 610, 1600, 70, { fontSize: 32, color: MUTED, align: 'center' })
      ],
      beats: []
    },
    {
      id: 'slide-2',
      background: { kind: 'theme' },
      notes: '',
      layout: 'content',
      showFooter: true,
      components: [
        text('text-4', 'Equation of motion', 120, 80, 1680, 110, { role: 'title', fontSize: 60, heading: true }),
        // One line, sized by hand (its slot is 700 high): it stays put when the layout changes, as do the objects under it.
        text('text-5', 'The system is modelled as a second-order mechanical system:', 120, 240, 1680, 70, { role: 'body' }),
        {
          id: 'eq-1',
          type: 'latex',
          layout: { x: 120, y: 360, w: 1680, h: 220 },
          rotation: 0,
          locked: false,
          hidden: false,
          props: { latex: 'M\\ddot{q} + C\\dot{q} + Kq = f', fontSize: 80, color: TEXT }
        },
        text('text-6', '- **M, C, K**: mass, damping and stiffness matrices\n- **q**: generalised coordinates\n- **f**: applied force', 120, 640, 1680, 260)
      ],
      // The equation appears on the first click, what its letters mean on the second.
      beats: [
        { id: 'click-1', items: [{ id: 'eq-1-appear', target: 'eq-1', clip: 'appear', at: 0 }] },
        { id: 'click-2', items: [{ id: 'text-6-appear', target: 'text-6', clip: 'appear', at: 0 }] }
      ]
    },
    {
      id: 'slide-3',
      background: { kind: 'theme' },
      notes: '',
      layout: 'content',
      showFooter: true,
      components: [
        text('text-7', 'How to use this deck', 120, 80, 1680, 110, { role: 'title', fontSize: 60, heading: true }),
        // Shorter than its slot (700) on purpose: room for objects under the list. It stays put when the layout changes.
        text(
          'text-8',
          '- Drag objects to move them; drag a corner to resize\n- Double-click text to edit it. Use the toolbar for **bold**, bullets and more\n- Type $…$ in a text box for inline math\n- Set "Appear" to reveal an object on a click\n- Press **F5** to present',
          120,
          240,
          1680,
          520,
          { role: 'body' }
        )
      ],
      beats: []
    }
  ],
  clips: [],
    eases: []
}

/** A new, empty project: one title slide. */
export function blankDeck(): Deck {
  let n = 0
  const slide: Slide = { id: 'slide-1', background: { kind: 'theme' }, notes: '', layout: 'title', showFooter: false, components: layoutComponents('title', (p) => `${p}-${++n}`), beats: [] }
  return { schemaVersion: SCHEMA_VERSION, title: 'Untitled presentation', canvas: { width: 1920, height: 1080 }, footer: { ...DEFAULT_FOOTER }, controls: DEFAULT_CONTROLS, theme: CLEAN_LIGHT, slides: [slide], clips: [],
    eases: [] }
}

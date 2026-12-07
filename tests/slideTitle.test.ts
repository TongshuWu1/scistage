import { describe, expect, it } from 'vitest'
import { fromPlain } from '../src/core/richtext'
import type { Slide } from '../src/core/schema'
import { slideTitle } from '../src/main/slideTitle'

// Slides in the shape get_deck sees them; only what slideTitle reads is filled in.
const text = (id: string, words: string, extra: Record<string, unknown> = {}) => ({ id, type: 'text', hidden: false, rotation: 0, layout: { x: 0, y: 0, w: 400, h: 60 }, props: { content: fromPlain(words) }, ...extra })
const group = (id: string, children: unknown[]) => ({ id, type: 'group', hidden: false, rotation: 0, layout: { x: 0, y: 0, w: 800, h: 400 }, children })
const slide = (components: unknown[], notes = ''): Slide => ({ id: 's', notes, components }) as unknown as Slide

describe('the title get_deck gives a slide', () => {
  const NOTE = 'Ask the room first, then reveal.'
  it("RL slide 8's shape: the notes element first at top level, the h1 two groups deep", () => {
    const s = slide(
      [
        text('s8-10', NOTE, { layout: { x: 0, y: 0, w: 1, h: 1 }, html: { tag: 'div', classes: ['note'] } }),
        group('s8-9', [group('s8-7', [text('s8-1', 'Part 1', { html: { tag: 'div', classes: ['dv-part'] } }), text('s8-2', 'How does a reward that comes at the end turn into a good move now?', { html: { tag: 'h1', classes: ['dv-q'] } })])])
      ],
      NOTE
    )
    expect(slideTitle(s)).toBe('How does a reward that comes at the end turn into a good move now?')
  })
  it('notes are never the title, even when they are the only text', () => {
    expect(slideTitle(slide([text('n', NOTE)], NOTE))).toBe('')
  })
  it('hidden objects and specks under 2 x 2 px are passed over', () => {
    expect(slideTitle(slide([text('a', 'Hidden', { hidden: true }), text('b', 'Speck', { layout: { x: 0, y: 0, w: 1, h: 30 } }), text('c', 'Seen')]))).toBe('Seen')
    expect(slideTitle(slide([group('g', [text('a', 'In a hidden group')]), text('c', 'Seen')].map((c, i) => (i === 0 ? { ...c, hidden: true } : c))))).toBe('Seen')
  })
  it('h1 before h2 before h3, wherever they are', () => {
    expect(slideTitle(slide([text('a', 'Three', { html: { tag: 'h3' } }), text('b', 'Two', { html: { tag: 'h2' } })]))).toBe('Two')
  })
  it("SciStage's own slide: the title box, else the first text", () => {
    expect(slideTitle(slide([text('a', 'Body first'), text('b', 'The title', { role: 'title' })]))).toBe('The title')
    expect(slideTitle(slide([text('a', 'Body first'), text('b', 'Second')]))).toBe('Body first')
  })
  it('one line, cut to about 80 characters', () => {
    expect(slideTitle(slide([text('a', `${'word '.repeat(30)}\nsecond line`)]))).toMatch(/^(word ){15}word…$/)
    expect(slideTitle(slide([text('a', 'First line\nSecond')]))).toBe('First line')
  })
})

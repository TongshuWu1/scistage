import { describe, expect, it } from 'vitest'
import { runCommand } from '@core/commands'
import { layoutComponents, mediaPlaces } from '@core/layouts'
import { emptyContent, fromPlain, isEmpty, setListAll } from '@core/richtext'
import { blankDeck } from '@core/sample'
import type { Slide } from '@core/schema'

const canvas = { width: 1920, height: 1080 }
let n = 0
const idFor = (p: string): string => `${p}-${++n}`
const slideOf = (layout: 'content' | 'two' | 'titleOnly' | 'blank'): Slide => ({ id: 's', background: { kind: 'theme' }, notes: '', layout, showFooter: false, components: layoutComponents(layout, idFor, canvas), beats: [] }) as Slide

describe('W18.2: body parts start as a bulleted list', () => {
  it('an emptied bulleted box keeps one empty bullet; a plain one keeps nothing', () => {
    expect(emptyContent([{ type: 'p', list: 'bullet', level: 2, runs: [{ text: '' }] }])).toEqual([{ type: 'p', list: 'bullet', level: 0, runs: [] }])
    expect(emptyContent(fromPlain(''))).toEqual([])
  })
  it('List None / Bullets / Numbers sets every paragraph, also of an empty box', () => {
    const two = fromPlain('a\nb')
    expect(setListAll(two, 'number').map((p) => p.list)).toEqual(['number', 'number'])
    expect(setListAll(setListAll(two, 'bullet'), null).map((p) => [p.list, p.level])).toEqual([[null, 0], [null, 0]])
    expect(setListAll([], 'bullet')).toEqual([{ type: 'p', list: 'bullet', level: 0, runs: [] }])
    expect(setListAll([{ type: 'p', list: 'bullet', level: 0, runs: [] }], null)).toEqual([])
  })
  it("Claude's objects.add of a text box is not bulleted", () => {
    const deck = blankDeck()
    const r = runCommand(deck, 'objects.add', { slideId: deck.slides[0]!.id, objects: [{ type: 'text', layout: { x: 0, y: 0, w: 400, h: 100 }, props: { content: fromPlain('Hello') } }] })
    if (!r.ok) throw new Error(r.error)
    const added = r.deck.slides[0]!.components.at(-1)!
    expect(added.type === 'text' && added.props.content.map((p) => p.list)).toEqual([null])
  })
})

describe('W18.3: where inserted pictures and videos go', () => {
  it('an empty body part: fitted inside its box with the picture\'s own shape, centred, and the part goes', () => {
    const s = slideOf('content')
    const body = s.components.find((c) => c.type === 'text' && c.role === 'body')!
    const [p] = mediaPlaces(s, [{ width: 4000, height: 1000 }], canvas)
    expect(p!.takes).toBe(body.id)
    // The body box is 1680 x 700 at (120, 240): a 4:1 picture is 1680 x 420, centred in it.
    expect(p!.box).toEqual({ x: 120, y: 380, w: 1680, h: 420 })
  })
  it('two columns: the first file takes the left part, the second the right, a third goes under the title', () => {
    const s = slideOf('two')
    const places = mediaPlaces(s, [{ width: 800, height: 600 }, { width: 800, height: 600 }, { width: 800, height: 600 }], canvas)
    const role = (id: string | null) => (id ? s.components.find((c) => c.id === id)?.type === 'text' && (s.components.find((c) => c.id === id) as { role?: string }).role : null)
    expect(places.map((p) => role(p.takes))).toEqual(['body', 'body2', null])
  })
  it('a part with words is not taken; no part: at most 60 % of the slide high, centred under the title', () => {
    const s = slideOf('content')
    const filled = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, props: { ...c.props, content: fromPlain('words') } } : c)) }
    const [p] = mediaPlaces(filled, [{ width: 3000, height: 3000 }], canvas)
    expect(p!.takes).toBe(null)
    expect(p!.box.h).toBeLessThanOrEqual(1080 * 0.6)
    // Under the title (which ends at y 190), centred in the room left.
    expect(p!.box.y).toBeGreaterThanOrEqual(190)
    expect(p!.box.x + p!.box.w / 2).toBeCloseTo(960, 0)
    expect(p!.box.y + p!.box.h / 2).toBeCloseTo(190 + (1080 - 190) / 2, 0)
  })
  it('a small picture is never enlarged; Blank centres on the slide', () => {
    const [p] = mediaPlaces(slideOf('blank'), [{ width: 200, height: 100 }], canvas)
    expect(p).toEqual({ box: { x: 860, y: 490, w: 200, h: 100 }, takes: null })
  })
  it('a hidden or locked empty part is not taken', () => {
    const s = slideOf('content')
    const locked = { ...s, components: s.components.map((c) => (c.type === 'text' && c.role === 'body' ? { ...c, locked: true } : c)) }
    expect(mediaPlaces(locked, [{ width: 800, height: 600 }], canvas)[0]!.takes).toBe(null)
  })
  it('the empty bulleted part counts as empty', () => {
    const s = slideOf('content')
    const body = s.components.find((c) => c.type === 'text' && c.role === 'body')!
    expect(body.type === 'text' && isEmpty(body.props.content)).toBe(true)
  })
})

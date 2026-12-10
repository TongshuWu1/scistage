import { describe, expect, it } from 'vitest'
import { CLIPS, bezierAt, bezierOf, clipDef, clipKind, easeAt, easeCss, easeName, NO_LIB, type ClipDef } from '@core/clips'
import { clipProblem, lockedEnds, usesInWords, usesOfClip } from '@core/clipEdit'
import { runCommand } from '@core/commands'
import { PATH_SAMPLES, inPathFrame, itemLength, keyframesFor, objectAt, pathPoint, pathTurn, trailOf, type Anim } from '@core/motion'
import { normalizeRotation, parseDeck, SCHEMA_VERSION, serializeDeck, type ClipUse, type Component, type Deck } from '@core/schema'

// Spec A2: clips of one's own, the new kinds of key values, saved curves, and curved paths.

function deckOf(beats: unknown[] = [], more: Record<string, unknown> = {}, version = SCHEMA_VERSION): Deck {
  const r = parseDeck(
    JSON.stringify({
      schemaVersion: version,
      title: 'Clips',
      slides: [
        {
          id: 's',
          components: [
            { id: 'box', type: 'shape', layout: { x: 100, y: 500, w: 200, h: 100 }, props: { fill: '#112233' } },
            { id: 'dot', type: 'shape', layout: { x: 900, y: 100, w: 100, h: 100 }, props: { shape: 'ellipse' } },
            { id: 'tag', type: 'shape', layout: { x: 500, y: 300, w: 100, h: 100 }, props: {} }
          ],
          beats
        },
        { id: 't', components: [{ id: 'other', type: 'shape', layout: { x: 0, y: 0, w: 50, h: 50 }, props: {} }], beats: [] }
      ],
      ...more
    })
  )
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (deck: Deck, id: string, params: unknown): Deck => {
  const r = runCommand(deck, id, params)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const result = <T,>(deck: Deck, id: string, params: unknown): { deck: Deck; result: T } => {
  const r = runCommand(deck, id, params)
  if (!r.ok) throw new Error(r.error)
  return { deck: r.deck, result: r.result as T }
}
const error = (deck: Deck, id: string, params: unknown): string => {
  const r = runCommand(deck, id, params)
  return r.ok ? 'no error' : r.error
}
const box = (deck: Deck, id = 'box'): Component => deck.slides[0]!.components.find((c) => c.id === id)!
const moved = (c: Component, x: number, y: number): Component => ({ ...c, layout: { ...(c as { layout: { x: number; y: number; w: number; h: number } }).layout, x, y } }) as Component
const use = (more: Partial<ClipUse> & { clip: string }): ClipUse => ({ id: 'i', target: 'box', at: 0, ...more })
const anim = (list: Anim[], css: string): Anim => list.find((a) => a.css === css)!
const values = (a: Anim): (string | number)[] => a.keyframes.map((k) => k.value)
const custom = (def: Partial<ClipDef> & { id: string; kind: ClipDef['kind'] }): ClipDef => ({ name: 'Mine', ms: 400, ease: 'linear', params: [], tracks: [], custom: true, ...def })

describe('the format', () => {
  it('a format 6 file opens as the current format, with no clips or curves of its own', () => {
    const d = deckOf([{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'fade-in' }] }], {}, 6)
    expect([d.schemaVersion, d.clips, d.eases]).toEqual([SCHEMA_VERSION, [], []])
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(7)
  })
  it('keeps a path, a cubic-bezier curve and a clip of its own through saving and opening', () => {
    const clip = { id: 'c-emphasis-1', name: 'Hop', kind: 'emphasis', ms: 400, ease: 'smooth', params: [], tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -60 } }, { t: 1, v: '$from' }] }], custom: true }
    const d = deckOf(
      [{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'change', ease: 'cubic-bezier(0.2, 1.4, 0.4, 1)', set: { 'layout.x': 900 }, path: { c1: [0.3, 0.5], c2: [0.7, 0.5], turn: true } }, { id: 'i2', target: 'dot', clip: 'c-emphasis-1', at: 100 }] }],
      { clips: [clip], eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] }] }
    )
    const again = parseDeck(serializeDeck(d))
    if (!again.ok) throw new Error(again.error)
    expect(again.deck).toEqual(d)
    expect(again.deck.slides[0]!.beats[0]!.items[0]!.path).toEqual({ c1: [0.3, 0.5], c2: [0.7, 0.5], turn: true })
  })
  it('refuses a clip whose id does not say its kind', () => {
    const r = parseDeck(JSON.stringify({ ...JSON.parse(serializeDeck(deckOf())), clips: [{ id: 'c-enter-1', name: 'X', kind: 'exit', ms: 1, ease: 'smooth', tracks: [], custom: true }] }))
    expect(r.ok).toBe(false)
  })
  it('the kind of a clip is read from its id alone', () => {
    expect([clipKind('fly-in'), clipKind('c-exit-3'), clipKind('c-change-mine'), clipKind('nothing')]).toEqual(['enter', 'exit', 'change', null])
  })
})

describe('curves', () => {
  it('a preset, a saved curve and a cubic-bezier all give a CSS curve; an unknown one plays as Smooth', () => {
    const lib = { clips: [], eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] as [number, number, number, number] }] }
    expect(easeCss('linear', lib)).toBe('linear')
    expect(easeCss('e-1', lib)).toBe('cubic-bezier(0.2,0,0,1)')
    expect(easeCss('cubic-bezier( .3, 1.5,.6 ,1 )', lib)).toBe('cubic-bezier(0.3,1.5,0.6,1)')
    expect(easeCss('gone', lib)).toBe(easeCss('smooth', lib))
    expect([easeName('e-1', lib), easeName('overshoot', lib), easeName('cubic-bezier(0,0,1,1)', lib)]).toEqual(['Snap', 'Overshoot', 'Custom curve'])
  })
  it('time cannot run backwards in a curve', () => {
    expect(bezierOf('cubic-bezier(1.2, 0, 0, 1)')).toBeNull()
    expect(bezierOf('cubic-bezier(0.2, -0.5, 0.8, 1.5)')).toEqual([0.2, -0.5, 0.8, 1.5])
    expect(bezierOf('ease-in')).toBeNull()
  })
  it('saves a curve by name, replaces it under the same name, and will not delete one in use', () => {
    let d = deckOf([{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'fade-in' }] }])
    const saved = result<{ easeId: string }>(d, 'eases.save', { name: 'Snap', bezier: [0.2, 0, 0, 1] })
    d = saved.deck
    expect(d.eases).toEqual([{ id: saved.result.easeId, name: 'Snap', bezier: [0.2, 0, 0, 1] }])
    d = run(d, 'eases.save', { name: 'Snap', bezier: 'cubic-bezier(0.3, 0, 0, 1)' })
    expect(d.eases.map((e) => e.bezier)).toEqual([[0.3, 0, 0, 1]])
    d = run(d, 'motion.update', { slideId: 's', itemId: 'i1', patch: { ease: saved.result.easeId } })
    // The saved curve shapes the stretch between the fade's two keys.
    expect(keyframesFor(d.slides[0]!.beats[0]!.items[0]!, clipDef('fade-in', d)!, null, box(d), d)[0]!.keyframes[0]!.easing).toBe('cubic-bezier(0.3,0,0,1)')
    expect(error(d, 'eases.remove', { easeId: saved.result.easeId })).toContain('still used once')
    d = run(d, 'motion.update', { slideId: 's', itemId: 'i1', patch: { ease: null } })
    expect(run(d, 'eases.remove', { easeId: saved.result.easeId }).eases).toEqual([])
    expect(error(d, 'eases.save', { name: 'Bad', bezier: [1.5, 0, 0, 1] })).toContain('between 0 and 1')
    expect(error(d, 'motion.update', { slideId: 's', itemId: 'i1', patch: { ease: 'e-99' } })).toContain('no curve')
  })

  it('renames a saved curve; the animations that use it keep it, and two curves cannot share a name', () => {
    let d = run(deckOf(), 'eases.save', { name: 'Snap', bezier: [0.2, 0, 0, 1] })
    d = run(d, 'eases.save', { name: 'Hop', bezier: [0.3, 1.4, 0.6, 1] })
    const [snap, hop] = d.eases
    d = run(d, 'eases.rename', { easeId: snap!.id, name: '  Quick  ' })
    expect(d.eases.map((e) => [e.id, e.name])).toEqual([[snap!.id, 'Quick'], [hop!.id, 'Hop']])
    expect(d.eases[0]!.bezier).toEqual([0.2, 0, 0, 1])
    expect(error(d, 'eases.rename', { easeId: hop!.id, name: 'Quick' })).toContain('already called "Quick"')
    expect(error(d, 'eases.rename', { easeId: 'e-99', name: 'X' })).toContain('no saved curve')
    expect(error(d, 'eases.rename', { easeId: hop!.id, name: '   ' })).toContain('needs a name')
    expect(run(d, 'eases.rename', { easeId: hop!.id, name: 'Hop' })).toBe(d)
  })
})

describe('the new kinds of key values', () => {
  const b = (): Component => box(deckOf())
  it('$from + add: so much more than before the click', () => {
    const def = custom({ id: 'c-emphasis-1', kind: 'emphasis', tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -40 } }, { t: 1, v: '$from' }] }] })
    expect(values(anim(keyframesFor(use({ clip: def.id }), def, b(), b(), NO_LIB), 'top'))).toEqual(['500px', '460px', '500px'])
  })
  it('$mix: a part of the way from before to after, past the end for an overshoot, plus an offset', () => {
    const def = custom({ id: 'c-change-1', kind: 'change', tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $mix: 0.25 } }, { t: 0.8, v: { $mix: 1.1, add: 5 } }, { t: 1, v: '$to' }] }] })
    const to = moved(b(), 500, 500)
    expect(values(anim(keyframesFor(use({ clip: def.id }), def, b(), to, NO_LIB), 'left'))).toEqual(['100px', '200px', '545px', '500px'])
  })
  it('a change with lanes shapes what its lanes name; everything else that changes moves plainly, as Change does', () => {
    // One own change clip, an overshoot on Position X, used on two objects.
    const def = custom({ id: 'c-change-1', kind: 'change', ease: 'smooth', tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.7, v: { $mix: 1.1 } }, { t: 1, v: '$to' }] }] })
    const plainChange = (to: Component): Anim[] => keyframesFor(use({ clip: 'change', ms: 400, ease: 'smooth' }), clipDef('change', NO_LIB)!, b(), to, NO_LIB)
    // On an object that moves right: only its lane plays, with the overshoot.
    const right = keyframesFor(use({ clip: def.id }), def, b(), moved(b(), 500, 500), NO_LIB)
    expect(right.map((a) => a.css)).toEqual(['left'])
    expect(values(right[0]!)).toEqual(['100px', '540px', '500px'])
    // On an object that moves down and is recoloured: the lane has nothing to shape (X stays), and the move
    // down and the colour play exactly as the built-in Change plays them, over the whole length with the curve.
    const downTo = { ...moved(b(), 100, 800), props: { ...(b() as { props: object }).props, fill: '#ff0000' } } as Component
    const down = keyframesFor(use({ clip: def.id }), def, b(), downTo, NO_LIB)
    expect(values(anim(down, 'left'))).toEqual(['100px', '100px', '100px'])
    expect(down.filter((a) => a.css !== 'left')).toEqual(plainChange(downTo))
    expect(down.filter((a) => a.css !== 'left').map((a) => [a.css, values(a), a.easing, a.duration])).toEqual([['top', ['500px', '800px'], 'cubic-bezier(.4,0,.2,1)', 400], ['fill', ['#112233', '#ff0000'], 'cubic-bezier(.4,0,.2,1)', 400]])
    // Moving both ways: the lane shapes X, and Y follows plainly. Nothing is played twice.
    const both = keyframesFor(use({ clip: def.id }), def, b(), moved(b(), 500, 800), NO_LIB)
    expect(both.map((a) => [a.css, values(a)])).toEqual([['left', ['100px', '540px', '500px']], ['top', ['500px', '800px']]])
    // Only a change does this: an emphasis with the same lane leaves what else differs alone.
    const emphasis = custom({ id: 'c-emphasis-1', kind: 'emphasis', tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: 10 } }, { t: 1, v: '$from' }] }] })
    expect(keyframesFor(use({ clip: emphasis.id }), emphasis, b(), downTo, NO_LIB).map((a) => a.css)).toEqual(['left'])
  })
  it('"Make my own" of a plain Change: lanes for what this animation changes, and it plays as before', () => {
    // On click 1 the box moves right and is recoloured; the dot is not changed.
    let d = deckOf([{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'change', set: { 'layout.x': 500, 'props.fill': '#ff0000' } }, { id: 'i2', target: 'dot', clip: 'change' }] }])
    const [before, after] = [objectAt(d.slides[0]!, 'box', 0)!, objectAt(d.slides[0]!, 'box', 1)!]
    const plainly = keyframesFor(d.slides[0]!.beats[0]!.items[0]!, clipDef('change', d)!, before, after, d)
    const made = result<{ clipId: string }>(d, 'clips.separate', { slideId: 's', itemId: 'i1' })
    d = made.deck
    const clip = d.clips[0]!
    expect([clip.name, clip.kind, clip.from]).toEqual(['Change (mine)', 'change', 'change'])
    expect(clip.tracks).toEqual([
      { prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] },
      { prop: 'fill', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }
    ])
    // The same values over the same time; the curve now sits on the stretch between the two keys.
    const mine = keyframesFor(d.slides[0]!.beats[0]!.items[0]!, clipDef(clip.id, d)!, before, after, d)
    expect(mine.map((a) => [a.part, a.css, values(a), a.duration, a.delay])).toEqual(plainly.map((a) => [a.part, a.css, values(a), a.duration, a.delay]))
    expect(mine.map((a) => [a.easing, a.keyframes[0]!.easing])).toEqual(plainly.map((a) => ['linear', a.easing]))
    // A middle key can be set now: a little past the end, then back.
    d = run(d, 'clips.setKey', { clipId: clip.id, prop: 'x', t: 0.7, value: { $mix: 1.1 } })
    expect(values(anim(keyframesFor(d.slides[0]!.beats[0]!.items[0]!, clipDef(clip.id, d)!, before, after, d), 'left'))).toEqual(['100px', '540px', '500px'])
    // A Change that changes nothing gets no lanes, and still follows whatever is changed later.
    const none = result<{ clipId: string }>(d, 'clips.separate', { slideId: 's', itemId: 'i2' })
    expect(none.deck.clips[1]!.tracks).toEqual([])
  })
  it('"Make my own" also finds an animation of a trigger, and gives a plain Change its lanes', () => {
    const d = deckOf([], {})
    const withTrigger = { ...d, slides: d.slides.map((s, n) => (n === 0 ? { ...s, triggers: [{ id: 't-box', on: { click: 'box' }, mode: 'toggle' as const, items: [{ id: 'k1', target: 'dot', clip: 'change', at: 0, set: { 'layout.y': 400 } }, { id: 'k2', target: 'tag', clip: 'pulse', at: 0 }] }] } : s)) }
    const made = result<{ clipId: string }>(withTrigger, 'clips.separate', { slideId: 's', itemId: 'k1' })
    expect(made.deck.slides[0]!.triggers![0]!.items.map((i) => i.clip)).toEqual([made.result.clipId, 'pulse'])
    expect(made.deck.clips[0]!.tracks).toEqual([{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }])
    expect(usesOfClip(made.deck, made.result.clipId)).toHaveLength(1)
    expect(error(withTrigger, 'clips.separate', { slideId: 's', itemId: 'nope' })).toContain('no animation with the id')
  })
  it('$mix of a colour is the nearer of the two', () => {
    const def = custom({ id: 'c-change-2', kind: 'change', tracks: [{ prop: 'fill', keys: [{ t: 0, v: '$from' }, { t: 0.4, v: { $mix: 0.4 } }, { t: 0.6, v: { $mix: 0.6 } }, { t: 1, v: '$to' }] }] })
    const to = { ...b(), props: { ...(b() as { props: object }).props, fill: '#ff0000' } } as Component
    expect(values(anim(keyframesFor(use({ clip: def.id }), def, b(), to, NO_LIB), 'fill'))).toEqual(['#112233', '#112233', '#ff0000', '#ff0000'])
  })
  it('$from × scale: so many times the value before; A1\'s add × times is unchanged', () => {
    const def = custom({ id: 'c-emphasis-2', kind: 'emphasis', tracks: [{ prop: 'w', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, scale: 1.5 } }, { t: 1, v: '$from' }] }, { prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: 10, times: -2 } }, { t: 1, v: '$from' }] }] })
    const out = keyframesFor(use({ clip: def.id }), def, b(), b(), NO_LIB)
    expect(values(anim(out, 'width'))).toEqual(['200px', '300px', '200px'])
    expect(values(anim(out, 'left'))).toEqual(['100px', '80px', '100px'])
  })
  it('a curve on a key shapes the stretch to the next key, also a saved one', () => {
    const lib = { clips: [], eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] as [number, number, number, number] }] }
    const def = custom({ id: 'c-emphasis-3', kind: 'emphasis', tracks: [{ prop: 'y', keys: [{ t: 0, v: '$from', ease: 'e-1' }, { t: 0.5, v: { $from: true, add: -40 }, ease: 'cubic-bezier(0.5,0,1,1)' }, { t: 1, v: '$from' }] }] })
    expect(anim(keyframesFor(use({ clip: def.id }), def, b(), b(), lib), 'top').keyframes.map((k) => k.easing)).toEqual(['cubic-bezier(0.2,0,0,1)', 'cubic-bezier(0.5,0,1,1)', undefined])
  })
})

describe('the ends of a clip are fixed', () => {
  it('by kind', () => {
    expect([lockedEnds('enter'), lockedEnds('exit'), lockedEnds('change'), lockedEnds('emphasis')]).toEqual([
      { first: null, last: '$to' },
      { first: '$from', last: null },
      { first: '$from', last: '$to' },
      { first: '$from', last: '$from' }
    ])
  })
  it('every built-in clip keeps the rule (so a copy of one is a valid clip)', () => {
    for (const c of CLIPS) expect([c.id, clipProblem({ ...c, id: `c-${c.kind}-x`, custom: true }, NO_LIB)]).toEqual([c.id, null])
  })
  it('a lane must start and end as the kind says, in plain words', () => {
    const lane = (kind: ClipDef['kind'], first: unknown, last: unknown): string | null => clipProblem(custom({ id: `c-${kind}-1`, kind, tracks: [{ prop: 'x', keys: [{ t: 0, v: first as never }, { t: 1, v: last as never }] }] }), NO_LIB)
    expect(lane('enter', { $to: true, add: -200 }, '$to')).toBeNull()
    expect(lane('enter', '$to', { $to: true, add: 5 })).toContain('must end as the object is')
    expect(lane('exit', '$from', { $from: true, add: 200 })).toBeNull()
    expect(lane('exit', 30, '$from')).toContain('must start as the object is')
    expect(lane('change', '$from', '$to')).toBeNull()
    expect(lane('change', '$from', { $mix: 0.9 })).toContain('must end')
    expect(lane('emphasis', '$from', 400)).toContain('must end')
  })
  it('keys are in order, with one at each end, and use only knobs and curves that exist', () => {
    const keys = (list: { t: number; v: unknown; ease?: string }[]): string | null => clipProblem(custom({ id: 'c-emphasis-1', kind: 'emphasis', tracks: [{ prop: 'x', keys: list as never }] }), NO_LIB)
    expect(keys([{ t: 0, v: '$from' }, { t: 0.5, v: 3 }, { t: 0.5, v: 4 }, { t: 1, v: '$from' }])).toContain('same moment')
    expect(keys([{ t: 0.2, v: '$from' }, { t: 1, v: '$from' }])).toContain('key at the start')
    expect(keys([{ t: 0, v: '$from' }, { t: 0.5, v: { $param: 'height' } }, { t: 1, v: '$from' }])).toContain('knob the clip does not have')
    expect(keys([{ t: 0, v: '$from', ease: 'e-9' }, { t: 1, v: '$from' }])).toContain('curve that does not exist')
  })
})

describe('clips of one\'s own, through the commands', () => {
  const start = (): Deck =>
    deckOf([
      { id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'fly-in', params: { direction: 'right' } }, { id: 'i2', target: 'dot', clip: 'fly-in' }] }
    ])
  it('"Make my own": one use gets a copy of the built-in, the other keeps the built-in', () => {
    const r = result<{ clipId: string }>(start(), 'clips.separate', { slideId: 's', itemId: 'i1' })
    const clip = r.deck.clips[0]!
    expect([clip.id, clip.name, clip.kind, clip.from, clip.custom]).toEqual([r.result.clipId, 'Fly in (mine)', 'enter', 'fly-in', true])
    expect(clip.id).toMatch(/^c-enter-/)
    expect(r.deck.slides[0]!.beats[0]!.items.map((i) => i.clip)).toEqual([clip.id, 'fly-in'])
    // It plays exactly as the built-in did, with the use's own knobs.
    const item = r.deck.slides[0]!.beats[0]!.items[0]!
    expect(keyframesFor(item, clipDef(item.clip, r.deck)!, null, box(r.deck), r.deck)).toEqual(keyframesFor({ ...item, clip: 'fly-in' }, clipDef('fly-in', r.deck)!, null, box(r.deck), r.deck))
    // The built-in ones are never touched.
    expect(error(r.deck, 'clips.setKey', { clipId: 'fly-in', prop: 'y', t: 0.5, value: 3 })).toContain('built-in clip and cannot be changed')
  })
  it('linked: changing a clip changes every animation that uses it, and only those', () => {
    let d = result<{ clipId: string }>(start(), 'clips.separate', { slideId: 's', itemId: 'i1' })
    const clipId = d.result.clipId
    let deck = run(d.deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { clip: clipId } })
    deck = run(deck, 'motion.add', { slideId: 't', click: 'new', item: { target: 'other', clip: 'fly-in' } })
    expect(usesInWords(usesOfClip(deck, clipId))).toBe('Used 2 times · on slide 1')
    deck = run(deck, 'clips.update', { clipId, patch: { ms: 900, name: 'Slow fly' } })
    expect(deck.slides[0]!.beats[0]!.items.map((i) => itemLength(i, deck))).toEqual([900, 900])
    expect(itemLength(deck.slides[1]!.beats[0]!.items[0]!, deck)).toBe(500)
    // A length of its own on one use still wins: that belongs to the use.
    deck = run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { ms: 200 } })
    expect(deck.slides[0]!.beats[0]!.items.map((i) => itemLength(i, deck))).toEqual([900, 200])
    // A separate copy for one use: from then on it no longer follows.
    d = result<{ clipId: string }>(deck, 'clips.separate', { slideId: 's', itemId: 'i2' })
    expect(d.deck.clips.map((c) => [c.name, c.from])).toEqual([['Slow fly', 'fly-in'], ['Slow fly copy', clipId]])
    expect(usesOfClip(d.deck, clipId).map((u) => u.itemId)).toEqual(['i1'])
  })
  it('a clip that is used cannot be deleted or change kind; an unused one can', () => {
    const d = result<{ clipId: string }>(start(), 'clips.separate', { slideId: 's', itemId: 'i1' })
    expect(error(d.deck, 'clips.remove', { clipId: d.result.clipId })).toContain('still in use (used once · on slide 1)')
    expect(error(d.deck, 'clips.update', { clipId: d.result.clipId, patch: { kind: 'exit' } })).toContain('is in use')
    const free = run(d.deck, 'motion.update', { slideId: 's', itemId: 'i1', patch: { clip: 'fade-in' } })
    expect(run(free, 'clips.remove', { clipId: d.result.clipId }).clips).toEqual([])
    const made = result<{ clipId: string }>(deckOf(), 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const turned = result<{ clipId: string }>(made.deck, 'clips.update', { clipId: made.result.clipId, patch: { kind: 'exit' } })
    expect([turned.result.clipId, turned.deck.clips.map((c) => [c.id, c.kind])]).toEqual(['c-exit-1', [['c-exit-1', 'exit']]])
  })
  it('a clip that a module plays cannot be deleted or change kind, even while no slide uses the module', () => {
    const made = result<{ clipId: string }>(deckOf(), 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const clipId = made.result.clipId
    const def = { name: 'Hopper', category: 'attention', slots: [{ name: 'object', label: 'Object', many: false, optional: false }], start: { kind: 'step' }, parts: [{ slot: 'object', clip: clipId }] }
    const d = run(made.deck, 'modules.define', { def })
    expect(error(d, 'clips.remove', { clipId })).toBe('"Hop" is played by the module "Hopper". Take it out of the module first, or delete the module.')
    expect(error(d, 'clips.update', { clipId, patch: { kind: 'exit' } })).toContain('"Hop" is played by the module "Hopper". So its kind cannot change.')
    // Other changes to the clip are fine: the module plays the changed clip.
    expect(run(d, 'clips.update', { clipId, patch: { ms: 900 } }).clips[0]!.ms).toBe(900)
  })
  it('a new name must be one no other animation has, built in or of one\'s own', () => {
    const a = result<{ clipId: string }>(deckOf(), 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const b = result<{ clipId: string }>(a.deck, 'clips.create', { kind: 'emphasis', name: 'Skip' })
    const id = b.result.clipId
    expect(error(b.deck, 'clips.update', { clipId: id, patch: { name: 'Hop' } })).toBe('Another animation is already called "Hop".')
    expect(error(b.deck, 'clips.update', { clipId: id, patch: { name: ' Pulse ' } })).toBe('Another animation is already called "Pulse".')
    expect(error(b.deck, 'clips.update', { clipId: id, patch: { name: '   ' } })).toBe('A clip needs a name.')
    expect(run(b.deck, 'clips.update', { clipId: id, patch: { name: '  Big hop ' } }).clips.map((c) => c.name)).toEqual(['Hop', 'Big hop'])
    // Its own name again, with another change, is fine.
    expect(run(b.deck, 'clips.update', { clipId: id, patch: { name: 'Skip', ms: 700 } }).clips[1]).toMatchObject({ name: 'Skip', ms: 700 })
  })
  it('setKey adds a lane with its fixed ends, sets keys in order, and keeps the ends fixed', () => {
    const made = result<{ clipId: string }>(deckOf(), 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const clipId = made.result.clipId
    let d = run(made.deck, 'clips.setKey', { clipId, prop: 'y', t: 0.5, value: { $from: true, add: -60 } })
    d = run(d, 'clips.setKey', { clipId, prop: 'y', t: 0.25, value: { $from: true, add: -45 }, ease: 'slowDown' })
    expect(d.clips[0]!.tracks).toEqual([{ prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.25, v: { $from: true, add: -45 }, ease: 'slowDown' }, { t: 0.5, v: { $from: true, add: -60 } }, { t: 1, v: '$from' }] }])
    // The same moment again changes that key; its curve stays unless taken away.
    d = run(d, 'clips.setKey', { clipId, prop: 'y', t: 0.25, value: { $from: true, add: -50 } })
    expect((d.clips[0]!.tracks as { keys: unknown[] }[])[0]!.keys[1]).toEqual({ t: 0.25, v: { $from: true, add: -50 }, ease: 'slowDown' })
    d = run(d, 'clips.setKey', { clipId, prop: 'y', t: 0.25, ease: null })
    expect((d.clips[0]!.tracks as { keys: unknown[] }[])[0]!.keys[1]).toEqual({ t: 0.25, v: { $from: true, add: -50 } })
    // A curve may be put on a fixed end; its value may not change.
    d = run(d, 'clips.setKey', { clipId, prop: 'y', t: 0, ease: 'speedUp' })
    expect(error(d, 'clips.setKey', { clipId, prop: 'y', t: 1, value: 700 })).toContain('is fixed')
    expect(error(d, 'clips.setKey', { clipId, prop: 'x', t: 0.5 })).toContain('needs a value')
    expect(error(d, 'clips.removeKey', { clipId, prop: 'y', t: 0 })).toContain('cannot be removed')
    d = run(d, 'clips.removeKey', { clipId, prop: 'y', t: 0.25 })
    expect((d.clips[0]!.tracks as { keys: { t: number }[] }[])[0]!.keys.map((k) => k.t)).toEqual([0, 0.5, 1])
    // It plays: used on the box, the hop goes 60 up and back.
    d = run(d, 'motion.add', { slideId: 's', click: 'new', item: { target: 'box', clip: clipId } })
    const item = d.slides[0]!.beats[0]!.items[0]!
    expect(values(anim(keyframesFor(item, clipDef(clipId, d)!, box(d), box(d), d), 'top'))).toEqual(['500px', '440px', '500px'])
  })
  it('a knob of a clip of one\'s own, as the command help says it', () => {
    const made = result<{ clipId: string }>(deckOf(), 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const id = made.result.clipId
    let d = run(made.deck, 'clips.update', { clipId: id, patch: { params: [{ name: 'height', label: 'Height', type: 'number', default: 60 }] } })
    d = run(d, 'clips.setKey', { clipId: id, prop: 'y', t: 0.5, value: { $from: true, add: { $param: 'height' }, times: -1 } })
    d = run(d, 'motion.add', { slideId: 's', click: 'new', item: { target: 'box', clip: id } })
    const item = (): ClipUse => d.slides[0]!.beats[0]!.items[0]!
    const tops = (): (string | number)[] => values(anim(keyframesFor(item(), clipDef(id, d)!, box(d), box(d), d), 'top'))
    const y = (box(d) as { layout: { y: number } }).layout.y
    expect(tops()).toEqual([`${y}px`, `${y - 60}px`, `${y}px`])
    d = run(d, 'motion.update', { slideId: 's', itemId: item().id, patch: { params: { height: 90 } } })
    expect(tops()).toEqual([`${y}px`, `${y - 90}px`, `${y}px`])
    // A knob that a key follows cannot be taken away.
    expect(error(d, 'clips.update', { clipId: id, patch: { params: [] } })).toMatch(/uses a knob the clip does not have/)
  })
  it('a new lane made from its first key has both ends as the object is, for every kind', () => {
    for (const [kind, key, ends] of [['enter', { t: 0, value: '$to' }, ['$to', '$to']], ['exit', { t: 1, value: '$from' }, ['$from', '$from']], ['emphasis', { t: 0, value: '$from' }, ['$from', '$from']]] as const) {
      const made = result<{ clipId: string }>(deckOf(), 'clips.create', { kind, name: 'Mine' })
      const d = run(made.deck, 'clips.setKey', { clipId: made.result.clipId, prop: 'rotate', ...key })
      const def = clipDef(made.result.clipId, d)!
      expect(def.tracks === 'auto' ? [] : def.tracks.find((t) => t.prop === 'rotate')!.keys.map((k) => [k.t, k.v])).toEqual([[0, ends[0]], [1, ends[1]]])
    }
  })
  it('does not copy the clip that belongs to imported HTML slides', () => {
    expect(error(deckOf(), 'clips.create', { from: 'classes' })).toBe("This change comes from the imported deck's own styles and can't be saved as your own animation.")
  })

  it('an enter clip of one\'s own hides the object until its click, as a built-in one does', () => {
    const made = result<{ clipId: string }>(deckOf(), 'clips.create', { from: 'fade-in' })
    const d = run(made.deck, 'motion.add', { slideId: 's', click: 'new', item: { target: 'box', clip: made.result.clipId } })
    const r = runCommand(d, 'motion.add', { slideId: 's', click: 'new', item: { target: 'box', clip: 'fly-in' } })
    expect(r.ok ? 'no error' : r.error).toContain('appears twice')
  })
  it('stagger by place on the slide', () => {
    let d = deckOf([{ id: 'c1', items: [{ id: 'a', target: 'dot', clip: 'pulse', at: 300 }, { id: 'b', target: 'box', clip: 'pulse', at: 100 }, { id: 'c', target: 'tag', clip: 'pulse', at: 700 }] }])
    const at = (deck: Deck): Record<string, number> => Object.fromEntries(deck.slides[0]!.beats[0]!.items.map((i) => [i.id, i.at]))
    expect(at(run(d, 'motion.stagger', { slideId: 's', itemIds: ['a', 'b', 'c'], gap: 100 }))).toEqual({ a: 300, b: 400, c: 500 })
    // box x 100, tag x 500, dot x 900; dot y 100, tag y 300, box y 500. The earliest start (100) is kept.
    expect(at(run(d, 'motion.stagger', { slideId: 's', itemIds: ['a', 'b', 'c'], gap: 100, order: 'leftToRight' }))).toEqual({ b: 100, c: 200, a: 300 })
    d = run(d, 'motion.stagger', { slideId: 's', itemIds: ['a', 'b', 'c'], gap: 250, order: 'topToBottom' })
    expect(at(d)).toEqual({ a: 100, c: 350, b: 600 })
  })
})

describe('curved paths', () => {
  const change = clipDef('change', NO_LIB)!
  const from = (): Component => box(deckOf())
  const point = (out: Anim[], i: number): [number, number] => [parseFloat(String(anim(out, 'left').keyframes[i]!.value)), parseFloat(String(anim(out, 'top').keyframes[i]!.value))]
  it('the curve starts at (0,0), ends at (1,0), and leaves and arrives towards its handles', () => {
    const p = { c1: [0.3, 0.5] as [number, number], c2: [0.7, 0.5] as [number, number] }
    expect([pathPoint(p, 0).u, pathPoint(p, 0).v, pathPoint(p, 1).u, pathPoint(p, 1).v]).toEqual([0, 0, 1, 0])
    expect(pathPoint(p, 0.5).u).toBeCloseTo(0.5, 10)
    expect(pathPoint(p, 0.5).v).toBeCloseTo(0.375, 10)
    expect(pathPoint(p, 0).dv / pathPoint(p, 0).du).toBeCloseTo(0.5 / 0.3)
    expect(pathPoint(p, 1).dv / pathPoint(p, 1).du).toBeCloseTo(-0.5 / 0.3)
  })
  it('a bent move is played as 48 straight pieces; start and end are exact, the middle lies to the left of travel', () => {
    const to = moved(from(), 900, 500)
    const out = keyframesFor(use({ clip: 'change', path: { c1: [0.3, 0.5], c2: [0.7, 0.5] }, ms: 800, ease: 'slowDown' }), change, from(), to, NO_LIB)
    const left = anim(out, 'left')
    expect([left.keyframes.length, anim(out, 'top').keyframes.length]).toEqual([PATH_SAMPLES + 1, PATH_SAMPLES + 1])
    expect([point(out, 0), point(out, PATH_SAMPLES)]).toEqual([[100, 500], [900, 500]])
    // Travelling to the right, "left" is up the slide: 0.375 of the 800 px way.
    expect(point(out, PATH_SAMPLES / 2)).toEqual([500, 200])
    // One curve for the whole move; the pieces themselves are even.
    expect([left.easing, left.duration, left.keyframes.some((k) => k.easing !== undefined)]).toEqual(['cubic-bezier(0,0,.2,1)', 800, false])
    expect(left.keyframes.map((k) => k.offset)[12]).toBeCloseTo(0.25)
  })
  it('handles on the straight line give the straight move', () => {
    const to = moved(from(), 500, 800)
    const out = keyframesFor(use({ clip: 'change', path: { c1: [1 / 3, 0], c2: [2 / 3, 0] } }), change, from(), to, NO_LIB)
    for (const i of [0, 12, 24, 36, 48]) {
      expect(point(out, i)[0]).toBeCloseTo(100 + (400 * i) / 48, 1)
      expect(point(out, i)[1]).toBeCloseTo(500 + (300 * i) / 48, 1)
    }
  })
  it('the bend keeps its shape when the end point moves: it turns and scales with the way', () => {
    const path = { c1: [0.3, 0.5] as [number, number], c2: [0.7, 0.5] as [number, number] }
    // Straight down by 400: left of travel is to the right of the slide.
    const out = keyframesFor(use({ clip: 'change', path }), change, from(), moved(from(), 100, 900), NO_LIB)
    expect(point(out, 24)).toEqual([250, 700])
  })
  it('turn along the path: it turns as the path does, from its own turn, with no jump at either end', () => {
    const net = (2 * Math.atan2(0.5, 0.3) * 180) / Math.PI
    const path = { c1: [0.3, 0.5] as [number, number], c2: [0.7, 0.5] as [number, number], turn: true }
    expect(pathTurn(path)).toBeCloseTo(net, 1)
    // After the click the object is turned by what the path turned (the update command sets this).
    const turned = { ...moved(from(), 900, 500), rotation: net } as Component
    const out = keyframesFor(use({ clip: 'change', path }), change, from(), turned, NO_LIB)
    const turn = values(anim(out, 'rotate')).map((v) => parseFloat(String(v)))
    expect(turn.length).toBe(PATH_SAMPLES + 1)
    // It starts as it stands, has made half the turn at the top of the arc, and ends as it then stays.
    expect(turn[0]).toBeCloseTo(0, 5)
    expect(turn[24]).toBeCloseTo(net / 2, 1)
    expect(turn[48]).toBeCloseTo(net, 1)
    // Each step follows the direction of travel: the turn between two samples is the path's turn between them.
    for (let i = 1; i <= 48; i++) expect(turn[i]! - turn[i - 1]!).toBeGreaterThan(0)
  })
  it('turn along the path: an object that ends with another turn gets there evenly, still without a jump', () => {
    const path = { c1: [0.3, 0.5] as [number, number], c2: [0.7, 0.5] as [number, number], turn: true }
    // The same turn before and after: it swings out and comes back to where it was.
    const out = keyframesFor(use({ clip: 'change', path }), change, from(), moved(from(), 900, 500), NO_LIB)
    const turn = values(anim(out, 'rotate')).map((v) => parseFloat(String(v)))
    expect([turn[0], turn[48]]).toEqual([0, 0])
    expect(turn[24]).toBeCloseTo(0, 1)
    expect(Math.abs(turn[8]!)).toBeGreaterThan(5)
    // From 350 to 10 degrees it goes the short way round, not back through 180.
    const a = { ...from(), rotation: 350 } as Component
    const b = { ...moved(from(), 900, 500), rotation: 10 } as Component
    const short = values(anim(keyframesFor(use({ clip: 'change', path: { c1: [1 / 3, 0], c2: [2 / 3, 0], turn: true } }), change, a, b, NO_LIB), 'rotate')).map((v) => parseFloat(String(v)))
    expect([short[0], short[24], short[48]]).toEqual([350, 360, 370])
  })
  it('how far a path turns: nothing when straight, and a handle on an end point still has a direction', () => {
    expect(pathTurn({ c1: [1 / 3, 0], c2: [2 / 3, 0] })).toBe(0)
    expect(pathTurn({ c1: [0.3, -0.5], c2: [0.7, -0.5] })).toBeCloseTo((-2 * Math.atan2(0.5, 0.3) * 180) / Math.PI, 1)
    expect(Number.isFinite(pathTurn({ c1: [0, 0], c2: [1, 0] }))).toBe(true)
    // Both handles on one point above the middle: up towards it, down from it.
    expect(pathTurn({ c1: [0.5, 0.5], c2: [0.5, 0.5] })).toBeCloseTo(90, 0)
  })
  it('the update command keeps the turn after the click in step with the path', () => {
    const d = deckOf([{ id: 'c1', items: [{ id: 'i2', target: 'dot', clip: 'change', set: { 'layout.x': 300 } }] }])
    const item = (deck: Deck): ClipUse => deck.slides[0]!.beats[0]!.items[0]!
    // Turns are kept to a tenth of a degree, as everywhere.
    const net = normalizeRotation(pathTurn({ c1: [0.3, 0.5], c2: [0.7, 0.5] }))
    let deck = run(d, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, 0.5], c2: [0.7, 0.5], turn: true } } })
    expect(item(deck).set).toEqual({ 'layout.x': 300, rotation: net })
    expect((objectAt(deck.slides[0]!, 'dot', 1) as { rotation: number }).rotation).toBe(net)
    // The handles move: the turn follows.
    deck = run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, 0.2], c2: [0.7, 0.2], turn: true } } })
    expect(item(deck).set!['rotation']).toBe(normalizeRotation(pathTurn({ c1: [0.3, 0.2], c2: [0.7, 0.2] })))
    // Another change of the animation leaves it alone.
    expect(item(run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { ms: 900 } })).set!['rotation']).toBe(normalizeRotation(pathTurn({ c1: [0.3, 0.2], c2: [0.7, 0.2] })))
    // Turn off: the object keeps its own turn again.
    expect(item(run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, 0.2], c2: [0.7, 0.2] } } })).set).toEqual({ 'layout.x': 300 })
    expect(item(run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: null } })).set).toEqual({ 'layout.x': 300 })
    // Unless its turn after the click was set to something else meanwhile.
    const own = run(deck, 'motion.update', { slideId: 's', itemId: 'i2', patch: { set: { 'layout.x': 300, rotation: 45 } } })
    expect(item(run(own, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: null } })).set).toEqual({ 'layout.x': 300, rotation: 45 })
    // A turn to the left is kept between 0 and 360.
    const left = run(d, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, -0.5], c2: [0.7, -0.5], turn: true } } })
    expect(item(left).set!['rotation']).toBeCloseTo(360 - net, 1)
  })
  it('the way an object takes, for drawing it on the slide', () => {
    const d = deckOf([{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'change', set: { 'layout.x': 900 }, path: { c1: [0.3, 0.5], c2: [0.7, 0.5] } }, { id: 'i2', target: 'dot', clip: 'fade-out' }, { id: 'i3', target: 'tag', clip: 'change', set: { 'layout.y': 700 } }] }])
    const [i1, i2, i3] = d.slides[0]!.beats[0]!.items
    const t = trailOf(d.slides[0]!, i1!, 1, d)!
    expect([t.start, t.end, t.points.length, t.bent]).toEqual([{ x: 100, y: 500 }, { x: 900, y: 500 }, PATH_SAMPLES + 1, true])
    // The handles are 30% and 70% along, half the way's length to the left: up the slide for a move to the right.
    expect([t.c1, t.c2]).toEqual([{ x: 340, y: 100 }, { x: 660, y: 100 }])
    expect(t.points[24]).toEqual({ x: 500, y: 200 })
    // A point on the slide, back in the frame of the move.
    expect(inPathFrame(t.start, t.end, t.c1)).toEqual([0.3, 0.5])
    expect(inPathFrame(t.start, t.end, { x: 500, y: 700 })).toEqual([0.5, -0.25])
    // Nothing to draw for an animation that does not move the object.
    expect(trailOf(d.slides[0]!, i2!, 1, d)).toBeNull()
    // A straight move: its handles lie on the line, a third and two thirds along.
    const s = trailOf(d.slides[0]!, i3!, 1, d)!
    expect([s.bent, s.start, s.end, Math.round(s.c1.y), Math.round(s.c2.y), s.c1.x]).toEqual([false, { x: 500, y: 300 }, { x: 500, y: 700 }, 433, 567, 500])
  })
  it('a move shorter than 4 px stays straight, and other animations of the use are untouched', () => {
    const near = keyframesFor(use({ clip: 'change', path: { c1: [0.3, 2], c2: [0.7, 2] } }), change, from(), moved(from(), 102, 500), NO_LIB)
    expect(anim(near, 'left').keyframes.length).toBe(2)
    const recoloured = { ...moved(from(), 900, 500), props: { ...(from() as { props: object }).props, fill: '#ff0000' } } as Component
    const out = keyframesFor(use({ clip: 'change', path: { c1: [0.3, 0.5], c2: [0.7, 0.5] } }), change, from(), recoloured, NO_LIB)
    expect(values(anim(out, 'fill'))).toEqual(['#112233', '#ff0000'])
  })
  it('fly in along a path: it still ends exactly in its place', () => {
    const fly = clipDef('fly-in', NO_LIB)!
    const out = keyframesFor(use({ clip: 'fly-in', params: { direction: 'left', distance: 400 }, path: { c1: [0.3, -0.4], c2: [0.7, -0.4] } }), fly, null, from(), NO_LIB)
    expect([point(out, 0), point(out, 48)]).toEqual([[-300, 500], [100, 500]])
    // To the right of travel is down the slide.
    expect(point(out, 24)[1]).toBeGreaterThan(500)
    expect(anim(out, 'opacity').keyframes.length).toBe(2)
  })
  it('an overshoot stays an overshoot along the curve', () => {
    const def = custom({ id: 'c-change-1', kind: 'change', tracks: [{ prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 0.75, v: { $mix: 1.1 } }, { t: 1, v: '$to' }] }, { prop: 'y', keys: [{ t: 0, v: '$from' }, { t: 0.75, v: { $mix: 1.1 } }, { t: 1, v: '$to' }] }] })
    const out = keyframesFor(use({ clip: def.id, path: { c1: [1 / 3, 0], c2: [2 / 3, 0] } }), def, from(), moved(from(), 900, 500), NO_LIB)
    expect(point(out, 36)[0]).toBeCloseTo(100 + 800 * 1.1, 0)
    expect(point(out, 48)).toEqual([900, 500])
  })
  it('only a use that moves the object can have a path', () => {
    const d = deckOf([{ id: 'c1', items: [{ id: 'i1', target: 'box', clip: 'fade-in' }, { id: 'i2', target: 'dot', clip: 'change', set: { 'layout.x': 300 } }] }])
    expect(error(d, 'motion.update', { slideId: 's', itemId: 'i1', patch: { path: { c1: [0.3, 0.5], c2: [0.7, 0.5] } } })).toContain('does not move the object')
    const bent = run(d, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: { c1: [0.3, 0.5], c2: [0.7, 0.5] } } })
    expect(bent.slides[0]!.beats[0]!.items[1]!.path).toEqual({ c1: [0.3, 0.5], c2: [0.7, 0.5] })
    expect(run(bent, 'motion.update', { slideId: 's', itemId: 'i2', patch: { path: null } }).slides[0]!.beats[0]!.items[1]!.path).toBeUndefined()
  })
})

describe('how far a curve has come at a moment', () => {
  it('starts at 0 and ends at 1, whatever the curve', () => {
    for (const ease of ['smooth', 'slowDown', 'speedUp', 'linear', 'overshoot', 'bounce', 'cubic-bezier(0.2, 1.4, 0.4, 1)']) {
      expect(easeAt(ease, NO_LIB, 0)).toBeCloseTo(0, 6)
      expect(easeAt(ease, NO_LIB, 1)).toBeCloseTo(1, 6)
    }
  })
  it('follows the curve in between', () => {
    expect(easeAt('linear', NO_LIB, 0.3)).toBe(0.3)
    // Slow down is ahead of even speed, speed up behind it.
    expect(easeAt('slowDown', NO_LIB, 0.5)).toBeGreaterThan(0.7)
    expect(easeAt('speedUp', NO_LIB, 0.5)).toBeLessThan(0.4)
    // A curve that is its own mirror image is half-way at half time.
    expect(bezierAt([0.4, 0, 0.6, 1], 0.5)).toBeCloseTo(0.5, 6)
    // Overshoot goes past the end before it settles.
    expect(Math.max(...[0.5, 0.6, 0.7, 0.8].map((t) => easeAt('overshoot', NO_LIB, t)))).toBeGreaterThan(1)
    // Jump at the end: nothing until the very end.
    expect([easeAt('hold', NO_LIB, 0.99), easeAt('hold', NO_LIB, 1)]).toEqual([0, 1])
    // Bounce first lands at 40.9% of its time (12 even steps up to its first marked stop), and is in the air again after.
    expect(easeAt('bounce', NO_LIB, 0.3636)).toBeCloseTo(1, 2)
    expect(easeAt('bounce', NO_LIB, 0.5)).toBeLessThan(0.9)
  })
  it('reads a saved curve by its id', () => {
    const lib = { clips: [], eases: [{ id: 'e-1', name: 'Snap', bezier: [0.2, 0, 0, 1] as [number, number, number, number] }] }
    expect(easeAt('e-1', lib, 0.5)).toBeCloseTo(bezierAt([0.2, 0, 0, 1], 0.5), 10)
    expect(easeAt('e-1', lib, 0.5)).toBeGreaterThan(0.8)
  })
})

import { describe, expect, it } from 'vitest'
import { clipDef, NO_LIB, type ClipTrack } from '../src/core/clips'
import { allLanes, whenForNewLane, choiceLanesToAdd, choiceNeeded, newChoiceKnob, whenLabel, whenOptions, withChoice, withLaneWhen, amountOf, clipMoment, recordedValue, clipTitle, fitHeight, fitScale, firstKeyOf, formOf, formsFor, inSeconds, lanesToAdd, knobOf, knobsFor, knobValue, newKnob, usesOfKnob, isTimed, keyRoom, lanesOf, valueOfForm, SNAP_MS, snapEdge, snapMove, tickLabel, tickStep, timesOf, valueBetween, valueWords } from '../src/core/timeline'
import type { ClipUse } from '../src/core/schema'
import { keyframesFor } from '../src/core/motion'

const use = (clip: string, extra: Partial<ClipUse> = {}): ClipUse => ({ id: 'i1', target: 'a', clip, at: 0, ...extra })

describe('the timeline ruler', () => {
  it('fits a click into the width, with room after its end', () => {
    const scale = fitScale(1400, 700)
    expect(1400 * scale).toBeLessThan(700)
    expect(1400 * scale).toBeGreaterThan(700 * 0.7)
  })
  it('does not blow a very short click up over the whole width', () => {
    expect(fitScale(100, 1000)).toBe(fitScale(0, 1000))
    expect(200 * fitScale(200, 1000)).toBeLessThanOrEqual(250)
  })
  it('labels every 100, 200 or 500 ms, then seconds, at least 56 px apart', () => {
    expect(tickStep(1)).toBe(100)
    expect(tickStep(0.35)).toBe(200)
    expect(tickStep(0.2)).toBe(500)
    expect(tickStep(0.1)).toBe(1000)
    expect(tickStep(0.03)).toBe(2000)
    for (const s of [2, 0.7, 0.33, 0.05, 0.021]) expect(tickStep(s) * s).toBeGreaterThanOrEqual(56)
  })
  it('writes times in seconds', () => {
    expect(tickLabel(0)).toBe('0')
    expect(tickLabel(200)).toBe('0.2')
    expect(tickLabel(1000)).toBe('1.0')
    expect(tickLabel(12500)).toBe('12.5')
    expect(inSeconds(620)).toBe('0.62 s')
    expect(inSeconds(1400)).toBe('1.40 s')
  })
})

describe('the drawer\'s first height', () => {
  it('fits its rows, three at least', () => {
    expect(fitHeight(1, 800)).toBe(34 + 24 + 3 * 26 + 14)
    expect(fitHeight(3, 800)).toBe(fitHeight(0, 800))
    expect(fitHeight(5, 800)).toBe(34 + 24 + 5 * 26 + 14)
  })
  it('takes at most 40% of the room, but still shows three rows', () => {
    expect(fitHeight(30, 800)).toBe(320)
    expect(fitHeight(30, 300)).toBe(fitHeight(3, 300))
  })
})

describe('where a dragged edge comes to rest', () => {
  it('goes to the 50 ms grid', () => {
    expect(snapEdge(212, [], 0.5, true)).toEqual({ ms: 200, guide: null })
    expect(snapEdge(226, [], 0.5, true)).toEqual({ ms: 250, guide: null })
    expect(SNAP_MS).toBe(50)
  })
  it('goes to another block\'s edge within 6 px, and says which', () => {
    // At 0.5 px per ms, 6 px are 12 ms.
    expect(snapEdge(330, [320, 700], 0.5, true)).toEqual({ ms: 320, guide: 320 })
    expect(snapEdge(334, [320, 700], 0.5, true)).toEqual({ ms: 350, guide: null })
  })
  it('takes the nearest of two edges in reach', () => {
    expect(snapEdge(326, [320, 330], 0.5, true).ms).toBe(330)
  })
  it('stays where it is with snapping off, and never before the click', () => {
    expect(snapEdge(212.4, [210], 0.5, false)).toEqual({ ms: 212, guide: null })
    expect(snapEdge(-40, [], 0.5, true).ms).toBe(0)
  })
})

describe('how far a dragged block moves', () => {
  it('puts its start on the grid', () => {
    expect(snapMove(100, 400, 130, [], 0.5, true)).toEqual({ delta: 150, guide: null })
  })
  it('lets its end meet another block\'s edge when that is nearer than any for its start', () => {
    // Start 100, 400 long, dragged by 95: its end (595) is 5 ms from the edge at 600.
    expect(snapMove(100, 400, 95, [600], 0.5, true)).toEqual({ delta: 100, guide: 600 })
    // 330 long: the end would be at 527, 3 ms from the edge at 530, and the start then is off the grid.
    expect(snapMove(100, 330, 97, [530], 0.5, true)).toEqual({ delta: 100, guide: 530 })
  })
  it('prefers the nearer of start and end', () => {
    // Start would be 203 (edge at 200: 3 ms), end 603 (edge at 610: 7 ms).
    expect(snapMove(100, 400, 103, [200, 610], 0.5, true)).toEqual({ delta: 100, guide: 200 })
  })
  it('does not start before the click, also for the earliest of several blocks', () => {
    expect(snapMove(100, 400, -300, [], 0.5, true).delta).toBe(-100)
    // Dragged by the block at 300, while another selected block starts at 100.
    expect(snapMove(300, 400, -280, [], 0.5, true, 100).delta).toBe(-100)
    expect(snapMove(300, 400, -280, [], 0.5, false, 100).delta).toBe(-100)
  })
  it('moves to the millisecond with snapping off', () => {
    expect(snapMove(100, 400, 33.4, [130], 0.5, false)).toEqual({ delta: 33, guide: null })
  })
})

describe('what a block says', () => {
  it('names the clip, with how many times it plays', () => {
    expect(clipTitle(use('fade-in'), NO_LIB)).toBe('Fade in')
    expect(clipTitle(use('pulse', { params: { count: 2 } }), NO_LIB)).toBe('Pulse x2')
    expect(timesOf(use('pulse', { params: { count: 3 } }), NO_LIB)).toBe(3)
    expect(timesOf(use('fade-in'), NO_LIB)).toBe(1)
    expect(clipTitle(use('gone'), NO_LIB)).toBe('gone')
  })
  it('knows which animations take no time', () => {
    expect(isTimed(use('appear'), NO_LIB)).toBe(false)
    expect(isTimed(use('fade-in'), NO_LIB)).toBe(true)
  })
})

describe('inside a clip: lanes and keys', () => {
  const flyIn = clipDef('fly-in', NO_LIB)!
  const use = (params?: ClipUse['params']): ClipUse => ({ id: 'i', target: 'box', clip: 'fly-in', at: 0, ...(params ? { params } : {}) }) as ClipUse

  it('shows the lanes this animation plays: the lane of its own direction, and the fade', () => {
    const lanes = lanesOf(flyIn, use({ direction: 'right' }))!
    expect(lanes.map((t) => [t.prop, t.when?.is ?? null])).toEqual([['x', 'right'], ['opacity', null]])
    expect(lanesOf(flyIn, use({ direction: 'top' }))!.map((t) => t.prop)).toEqual(['y', 'opacity'])
    // No direction given: the knob's own default decides.
    expect(lanesOf(flyIn, use())!.length).toBe(2)
  })
  it('a plain Change has no lanes: it works out by itself what changes', () => {
    expect(lanesOf(clipDef('change', NO_LIB)!, use())).toBeNull()
  })
  it('says a value in plain words', () => {
    expect(valueWords('$from', flyIn)).toBe('As before')
    expect(valueWords('$to', flyIn)).toBe('As on the slide')
    expect(valueWords(0.25, flyIn)).toBe('0.25')
    expect(valueWords({ $from: true, add: 40 }, flyIn)).toBe('Start + 40')
    expect(valueWords({ $to: true, add: -200 }, flyIn)).toBe('End − 200')
    expect(valueWords({ $from: true, add: 20, times: -2 }, flyIn)).toBe('Start − 40')
    expect(valueWords({ $mix: 1.1 }, flyIn)).toBe('110% of the way')
    expect(valueWords({ $mix: 0.5, add: -8 }, flyIn)).toBe('50% of the way − 8')
    expect(valueWords({ $from: true, scale: 1.2 }, flyIn)).toBe('Start × 1.2')
    expect(valueWords({ $to: true, add: { $param: 'distance' }, times: -1 }, flyIn)).toBe('End − knob Distance')
    expect(valueWords({ $param: 'distance' }, flyIn)).toBe('Knob: Distance')
  })
  it('a new key starts as what the lane already is at that moment', () => {
    const lane = (keys: ClipTrack['keys']): ClipTrack => ({ prop: 'y', keys })
    expect(valueBetween(lane([{ t: 0, v: 0 }, { t: 1, v: 1 }]), 0.25, 'enter')).toBe(0.25)
    expect(valueBetween(lane([{ t: 0, v: { $to: true, add: -300 } }, { t: 1, v: '$to' }]), 0.5, 'enter')).toEqual({ $to: true, add: -150 })
    expect(valueBetween(lane([{ t: 0, v: '$from' }, { t: 0.5, v: { $from: true, add: -40 } }, { t: 1, v: '$from' }]), 0.75, 'emphasis')).toEqual({ $from: true, add: -20 })
    expect(valueBetween(lane([{ t: 0, v: '$from' }, { t: 1, v: '$to' }]), 0.8, 'change')).toEqual({ $mix: 0.8 })
    expect(valueBetween(lane([{ t: 0, v: '$from' }, { t: 0.6, v: { $mix: 1.2 } }, { t: 1, v: '$to' }]), 0.8, 'change')).toEqual({ $mix: 1.1 })
    // What cannot be mixed: a copy of the key before, so nothing changes by adding it.
    expect(valueBetween({ prop: 'fill', keys: [{ t: 0, v: '$from' }, { t: 0.5, v: '#ff0000' }, { t: 1, v: '$from' }] }, 0.7, 'emphasis')).toBe('#ff0000')
    expect(valueBetween(lane([{ t: 0, v: { $to: true, add: { $param: 'distance' } } }, { t: 1, v: '$to' }]), 0.5, 'enter')).toEqual({ $to: true, add: { $param: 'distance' } })
  })
  it('a key is dragged between its neighbours, never onto them', () => {
    const track: ClipTrack = { prop: 'y', keys: [{ t: 0, v: 0 }, { t: 0.4, v: 1 }, { t: 0.9, v: 2 }, { t: 1, v: 3 }] }
    expect(keyRoom(track, 1)).toEqual({ min: 0.01, max: 0.89 })
    const r = keyRoom(track, 2)
    expect([r.min, r.max].map((n) => Math.round(n * 100) / 100)).toEqual([0.41, 0.99])
  })
})

describe('the key panel: how a value is said', () => {
  it('knows the form of a value', () => {
    expect([formOf('$from', 'x'), formOf('$to', 'x'), formOf(0.5, 'opacity'), formOf('#ff0000', 'fill'), formOf('inset(0 0 0 0)', 'clip')]).toEqual(['from', 'to', 'number', 'color', 'other'])
    expect([formOf({ $from: true, add: 40 }, 'y'), formOf({ $to: true, add: -200 }, 'x'), formOf({ $mix: 1.1 }, 'x'), formOf({ $from: true, scale: 1.2 }, 'w')]).toEqual(['fromAdd', 'toAdd', 'mix', 'scale'])
    expect([formOf({ $param: 'color' }, 'fill'), formOf({ $to: true, add: { $param: 'distance' }, times: -1 }, 'x')]).toEqual(['knob', 'knob'])
  })
  it('offers the forms that fit the lane', () => {
    expect(formsFor('fill', 'emphasis')).toEqual(['from', 'to', 'color'])
    expect(formsFor('x', 'enter')).toEqual(['from', 'to', 'fromAdd', 'toAdd', 'number'])
    expect(formsFor('y', 'change')).toContain('mix')
    expect(formsFor('w', 'emphasis')).toContain('scale')
    expect(formsFor('opacity', 'enter')).toEqual(['number', 'from', 'to'])
  })
  it('reads and writes the number of a form', () => {
    expect([amountOf(0.5), amountOf({ $from: true, add: 20, times: -2 }), amountOf({ $mix: 1.1 }), amountOf({ $from: true, scale: 1.2 }), amountOf('$from'), amountOf({ $param: 'x' })]).toEqual([0.5, -40, 110, 1.2, null, null])
    expect(valueOfForm('fromAdd', -40, '')).toEqual({ $from: true, add: -40 })
    expect(valueOfForm('toAdd', 120, '')).toEqual({ $to: true, add: 120 })
    expect(valueOfForm('mix', 110, '')).toEqual({ $mix: 1.1 })
    expect(valueOfForm('scale', 1.5, '')).toEqual({ $from: true, scale: 1.5 })
    expect([valueOfForm('from', 3, ''), valueOfForm('to', 3, ''), valueOfForm('number', 0.25, ''), valueOfForm('color', 0, '#00ff00')]).toEqual(['$from', '$to', 0.25, '#00ff00'])
  })
})

describe('recording at the playhead writes relative values', () => {
  it('an entrance: the end place plus an offset', () => {
    expect(recordedValue('enter', undefined, 0.5, -120.04)).toEqual({ $to: true, add: -120 })
  })
  it('an exit and an emphasis: the start place plus an offset', () => {
    expect(recordedValue('exit', undefined, 0.5, 80)).toEqual({ $from: true, add: 80 })
    expect(recordedValue('emphasis', undefined, 0.3, -40.26)).toEqual({ $from: true, add: -40.3 })
  })
  it('a change: a share of the way, plus what is left over', () => {
    // The click moves the object 400 to the right. At 60% of a straight lane it is drawn at the end place
    // minus 160 (offset from the end: -160). Moved 100 further right, the offset is -60.
    const lane: ClipTrack = { prop: 'x', keys: [{ t: 0, v: '$from' }, { t: 1, v: '$to' }] }
    const v = recordedValue('change', lane, 0.6, -60, 400) as { $mix: number; add: number }
    expect(v).toEqual({ $mix: 0.6, add: 100 })
    // What it says is the place it was put: before + 60% of 400 + 100 = the end place - 60.
    expect(v.$mix * 400 + v.add).toBe(400 - 60)
    // On the lane's own way, nothing is left over.
    expect(recordedValue('change', lane, 0.6, -160, 400)).toEqual({ $mix: 0.6 })
    // Without a lane the share is the moment itself.
    expect(recordedValue('change', undefined, 0.25, 0, 0)).toEqual({ $mix: 0.25 })
  })
  it('knows the moment of the clip under the playhead', () => {
    expect(clipMoment(700, 200, 1000)).toBe(0.5)
    expect(clipMoment(333, 0, 1000)).toBe(0.33)
    expect([clipMoment(200, 200, 1000), clipMoment(1200, 200, 1000), clipMoment(100, 200, 1000), clipMoment(1500, 200, 1000), clipMoment(0, 0, 0)]).toEqual([null, null, null, null, null])
  })
})

describe('knobs of a clip of one\'s own', () => {
  const hop = { id: 'c-emphasis-1', name: 'Hop', kind: 'emphasis' as const, ms: 600, ease: 'smooth', custom: true as const, params: [{ name: 'amount', label: 'Height', type: 'number' as const, default: 40 }, { name: 'color', label: 'Glow', type: 'color' as const, default: '#ff0000' }], tracks: [
    { prop: 'y' as const, keys: [{ t: 0, v: '$from' as const }, { t: 0.5, v: { $from: true as const, add: { $param: 'amount' }, times: -1 } }, { t: 1, v: '$from' as const }] },
    { prop: 'fill' as const, keys: [{ t: 0, v: '$from' as const }, { t: 0.5, v: { $param: 'color' } }, { t: 1, v: '$from' as const }] }
  ] }
  it('reads how a value follows a knob', () => {
    expect(knobOf({ $from: true, add: { $param: 'amount' }, times: -1 }, 'y')).toEqual({ name: 'amount', form: 'fromAdd', times: -1 })
    expect(knobOf({ $to: true, add: { $param: 'amount' } }, 'x')).toEqual({ name: 'amount', form: 'toAdd', times: 1 })
    expect(knobOf({ $param: 'color' }, 'fill')).toEqual({ name: 'color', form: 'color', times: 1 })
    expect(knobOf({ $param: 'amount' }, 'opacity')).toEqual({ name: 'amount', form: 'number', times: 1 })
    for (const v of ['$from', 12, { $from: true as const, add: 40 }, { $mix: 0.5, add: 3 }, { $from: true as const, scale: 2 }]) expect(knobOf(v, 'x')).toBeNull()
  })
  it('writes a value that follows a knob, and reads it back the same', () => {
    expect(knobValue({ name: 'amount', form: 'fromAdd', times: -1 })).toEqual({ $from: true, add: { $param: 'amount' }, times: -1 })
    expect(knobValue({ name: 'amount', form: 'toAdd', times: 1 })).toEqual({ $to: true, add: { $param: 'amount' } })
    expect(knobValue({ name: 'color', form: 'color', times: 1 })).toEqual({ $param: 'color' })
    for (const use of [{ name: 'a', form: 'fromAdd' as const, times: 2 }, { name: 'a', form: 'toAdd' as const, times: 1 }, { name: 'a', form: 'number' as const, times: 1 }]) expect(knobOf(knobValue(use), 'x')).toEqual(use)
  })
  it('offers number knobs to numbers and offsets, colour knobs to colours, none to the rest', () => {
    expect(knobsFor(hop, 'fromAdd').map((p) => p.name)).toEqual(['amount'])
    expect(knobsFor(hop, 'number').map((p) => p.name)).toEqual(['amount'])
    expect(knobsFor(hop, 'color').map((p) => p.name)).toEqual(['color'])
    for (const f of ['from', 'to', 'mix', 'scale'] as const) expect(knobsFor(hop, f)).toEqual([])
  })
  it('a new knob gets a name no other knob of the clip has', () => {
    expect(newKnob({ ...hop, params: [] }, 'number')).toEqual({ name: 'amount', label: 'Amount', type: 'number', default: 40 })
    expect(newKnob(hop, 'number')).toMatchObject({ name: 'amount-2', label: 'Amount 2' })
    expect(newKnob(hop, 'color')).toMatchObject({ name: 'color-2', label: 'Color 2', type: 'color' })
  })
  it('counts the keys that follow a knob', () => {
    expect([usesOfKnob(hop, 'amount'), usesOfKnob(hop, 'color'), usesOfKnob(hop, 'none')]).toEqual([1, 1, 0])
  })
  it('a clip whose keys follow knobs plays with the knob of each use', () => {
    const box = { id: 'box', type: 'shape' as const, layout: { x: 100, y: 300, w: 200, h: 100 }, props: { shape: 'rect' as const, fill: '#112233' } }
    const lib = { clips: [hop], eases: [] }
    const anims = keyframesFor({ id: 'i', target: 'box', clip: hop.id, at: 0, params: { amount: 90 } }, hop, box as never, box as never, lib)
    expect(anims.find((a) => a.css === 'top')!.keyframes.map((k) => k.value)).toEqual(['300px', '210px', '300px'])
    expect(anims.find((a) => a.css === 'fill')!.keyframes[1]!.value).toBe('#ff0000')
  })
})

describe('a new lane', () => {
  it('offers what the clip does not animate yet', () => {
    expect(lanesToAdd(clipDef('pulse', NO_LIB)!)).toEqual(['x', 'y', 'w', 'h', 'rotate', 'opacity', 'fill', 'color', 'stroke'])
    // Fly in moves along x or y by its Direction knob: neither is offered a second time.
    expect(lanesToAdd(clipDef('fly-in', NO_LIB)!)).toEqual(['w', 'h', 'scale', 'rotate', 'fill', 'color', 'stroke'])
    expect(lanesToAdd(clipDef('change', NO_LIB)!)).toEqual([])
  })
  it('starts a lane that changes nothing, for every kind', () => {
    expect([firstKeyOf('enter'), firstKeyOf('exit'), firstKeyOf('emphasis'), firstKeyOf('change')]).toEqual([{ t: 0, value: '$to' }, { t: 1, value: '$from' }, { t: 0, value: '$from' }, { t: 0, value: '$from' }])
  })
})

describe('choice knobs: lanes that play for one choice', () => {
  const flyIn = clipDef('fly-in', NO_LIB)!
  const xLeft = (flyIn.tracks as ClipTrack[]).find((t) => t.prop === 'x' && t.when?.is === 'left')!
  const opacity = (flyIn.tracks as ClipTrack[]).find((t) => t.prop === 'opacity')!
  it('a new choice knob has two choices and a free name; a third choice gets a value of its own', () => {
    const knob = newChoiceKnob(clipDef('pulse', NO_LIB)!)
    expect(knob).toEqual({ name: 'choice', label: 'Choice', type: 'choice', default: 'a', choices: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] })
    expect(newChoiceKnob({ ...clipDef('pulse', NO_LIB)!, params: [knob] }).name).toBe('choice-2')
    expect(withChoice(knob).choices).toEqual([{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }, { value: 'c3', label: 'Choice 3' }])
  })
  it('every lane is listed, with whether this use plays it', () => {
    const lanes = allLanes(flyIn, use('fly-in', { params: { direction: 'top' } }))!
    expect(lanes.map((l) => [l.track.prop, l.track.when?.is ?? 'always', l.plays])).toEqual([
      ['x', 'left', false],
      ['x', 'right', false],
      ['y', 'top', true],
      ['y', 'bottom', false],
      ['opacity', 'always', true]
    ])
    expect(allLanes(clipDef('change', NO_LIB)!, use('change'))).toBeNull()
  })
  it('"+ Lane" also offers a lane for a choice that a property has none for yet', () => {
    expect(choiceLanesToAdd(flyIn).map((l) => [l.label, l.when.is])).toEqual([['Position X · From the top', 'top'], ['Position X · From the bottom', 'bottom'], ['Position Y · From the left', 'left'], ['Position Y · From the right', 'right']])
    expect(choiceLanesToAdd(clipDef('pulse', NO_LIB)!)).toEqual([])
  })
  it('a lane made by recording joins the lanes per choice: it is the one for this animation\'s choice', () => {
    // Fly in from the left has Position Y lanes for "top" and "bottom" only.
    expect(whenForNewLane(flyIn, use('fly-in'), 'y')).toEqual({ param: 'direction', is: 'left' })
    expect(whenForNewLane(flyIn, use('fly-in', { params: { direction: 'right' } }), 'y')).toEqual({ param: 'direction', is: 'right' })
    expect(whenForNewLane(flyIn, use('fly-in'), 'w')).toBeNull()
  })
  it('a lane\'s tag says when it plays', () => {
    expect([whenLabel(flyIn, xLeft.when), whenLabel(flyIn, opacity.when)]).toEqual(['From the left', 'Always'])
  })
  it('the tag offers what does not clash: one "Always" lane or lanes per choice, never both', () => {
    // Opacity is the only lane of its property: Always (on), or any one direction.
    const o = whenOptions(flyIn, opacity)
    expect(o.options.map((x) => [x.label, x.group, x.on])).toEqual([['Always', null, true], ['From the left', 'Only when Direction is', false], ['From the right', 'Only when Direction is', false], ['From the top', 'Only when Direction is', false], ['From the bottom', 'Only when Direction is', false]])
    expect(o.hidden).toBeNull()
    // Position X has a lane for "left" and one for "right": this one can stay or take a direction no X lane has.
    const x = whenOptions(flyIn, xLeft)
    expect(x.options.map((o2) => [o2.label, o2.on])).toEqual([['From the left', true], ['From the top', false], ['From the bottom', false]])
    expect(x.hidden).toBe('Position X has lanes for other choices, so it cannot play always')
  })
  it('changing when a lane plays, and what is refused', () => {
    const tracks = flyIn.tracks as ClipTrack[]
    const moved = withLaneWhen(tracks, 'opacity', null, { param: 'direction', is: 'left' })
    expect(moved.find((t) => t.prop === 'opacity')!.when).toEqual({ param: 'direction', is: 'left' })
    expect(withLaneWhen(moved, 'opacity', { param: 'direction', is: 'left' }, null).find((t) => t.prop === 'opacity')).toEqual(opacity)
    expect(() => withLaneWhen(tracks, 'x', { param: 'direction', is: 'left' }, { param: 'direction', is: 'right' })).toThrow('Another Position X lane would play at the same time.')
    expect(() => withLaneWhen(tracks, 'x', { param: 'direction', is: 'left' }, null)).toThrow('Another Position X lane would play at the same time.')
    expect(() => withLaneWhen(tracks, 'scale', null, null)).toThrow('There is no such Size lane.')
  })
  it('a choice that lanes need, that the knob starts as, or that is one of only two cannot be deleted', () => {
    const knob = flyIn.params.find((p) => p.name === 'direction')!
    expect(choiceNeeded(flyIn, knob, 'right')).toBe('1 lane plays only for it')
    const free = { ...flyIn, tracks: (flyIn.tracks as ClipTrack[]).filter((t) => t.when?.is !== 'left' && t.when?.is !== 'bottom') }
    expect(choiceNeeded(free, knob, 'left')).toBe('It is what the knob starts as')
    expect(choiceNeeded(free, knob, 'bottom')).toBeNull()
    const two = newChoiceKnob(clipDef('pulse', NO_LIB)!)
    expect(choiceNeeded({ ...clipDef('pulse', NO_LIB)!, params: [two] }, two, 'b')).toBe('A choice knob needs two choices')
  })
})

import { describe, expect, it } from 'vitest'
import { easeOf, enterChoice, exitChoice, INSIDE, LIST_ORDER, MOVED_BY_CODE, SHOWS_TWICE, CURRENT_HIGHLIGHT, currentFragmentStyler, nameOf, stepsToBeats, translateOf, type StepPlace } from '../src/core/htmlSteps'
import { mapCapturedDeck } from '../src/core/htmlImport'
import type { CapturedDeck, CapturedElementNode, CapturedSlide, StepDiff, TransitionRan } from '../src/core/htmlCapture'
import { dropOrphans, isVisibleAt, motionProblem, objectAt, settleMotion, viewAt } from '../src/core/motion'
import { clipDef, NO_LIB, paramOf } from '../src/core/clips'
import { NESTED_TARGETS_FORMAT, parseDeck, SCHEMA_VERSION, type Slide } from '../src/core/schema'
import { triggerProblem } from '../src/core/triggers'

// ---- small builders -------------------------------------------------------------------

type Spec = { tag: string; cls?: string; kids?: (Spec | string)[] }
const el = (tag: string, cls?: string, ...kids: (Spec | string)[]): Spec => ({ tag, ...(cls ? { cls } : {}), kids })

/** A captured slide from specs, its elements laid out in a column, display by tag. */
function slideOf(kids: (Spec | string)[], steps: StepDiff[]): CapturedSlide {
  const elements: CapturedSlide['elements'] = []
  const build = (s: Spec, path: string): CapturedElementNode => {
    let i = 0
    const children = (s.kids ?? []).map((k) => (typeof k === 'string' ? k : build(k, path === '' ? String(i++) : `${path}/${i++}`)))
    const inline = s.tag === 'span' || s.tag === 'b'
    elements.push({ path, tag: s.tag, display: inline ? 'inline' : s.tag === 'li' ? 'list-item' : 'block', position: 'static', visibility: 'visible', opacity: 1, fontSize: 20, fontWeight: 400, color: 'rgb(0, 0, 0)', x: 0, y: 40 * elements.length, w: 600, h: 30 })
    return { tag: s.tag, path, attrs: s.cls ? { class: s.cls } : {}, children }
  }
  const tree = build({ tag: 'section', cls: 'slide', kids }, '')
  return { index: 0, html: '', tree, tag: 'section', display: 'block', box: { x: 0, y: 0, w: 1600, h: 900 }, frame: 0, steps, elements, notes: '', screenshot: '', posters: [] }
}
const step = (d: Partial<StepDiff>): StepDiff => ({ shown: [], hidden: [], classes: [], moved: [], ...d })
function deckOf(slide: CapturedSlide, how = 'generic:SECTION.slide'): CapturedDeck {
  return {
    format: 'scistage-captured-deck', version: 1,
    source: { file: 'deck.html', title: 'Steps', how, driven: 'Space' },
    size: { width: 1600, height: 900 }, responsive: true, rem: 16,
    frames: [[{ tag: 'html', classes: [], attrs: {} }, { tag: 'body', classes: [], attrs: {} }]],
    slides: [slide], css: { slide: '', doc: '' }, scripts: [], resources: [],
    report: { slides: 1, steps: slide.steps?.length ?? 0, slidesWithoutSteps: [], elements: 0, madeByCode: 0, canvases: 0, videos: 0, iframes: 0, resources: { copied: 0, failed: [] }, stylesheets: { read: 0, fetched: [], failed: [] }, scripts: 0, notes: 0, pageErrors: [], seconds: 0 }
  } as CapturedDeck
}
const ran = (props: string[], from: TransitionRan['from'] = {}, to: TransitionRan['to'] = {}, ms = 400, ease = 'ease-out'): TransitionRan => ({ props, ms, delay: 0, ease, from, to })
const summary = (s: { beats: { items: { target: string; clip: string; params?: unknown }[] }[] }): string[][] => s.beats.map((b) => b.items.map((i) => `${i.target}:${i.clip}${i.params ? ' ' + JSON.stringify(i.params) : ''}`))

// ---- pieces ---------------------------------------------------------------------------

describe('easeOf', () => {
  it('maps CSS keywords and curves to the nearest SciStage ease', () => {
    expect(easeOf('linear')).toBe('linear')
    expect(easeOf('ease')).toBe('smooth')
    expect(easeOf('ease-in-out')).toBe('smooth')
    expect(easeOf('ease-out')).toBe('slowDown')
    expect(easeOf('ease-in')).toBe('speedUp')
    expect(easeOf('cubic-bezier(0.34, 1.56, 0.64, 1)')).toBe('overshoot')
    expect(easeOf('cubic-bezier(0.2, 0.8, 0.2, 1)')).toBe('slowDown')
    expect(easeOf('cubic-bezier(0.7, 0, 0.84, 0)')).toBe('speedUp')
    expect(easeOf('steps(4, end)')).toBe('hold')
    expect(easeOf('nonsense')).toBeUndefined()
    expect(easeOf(undefined)).toBeUndefined()
  })
})

describe('translateOf', () => {
  it('reads the offset of translate functions and matrices', () => {
    expect(translateOf('translateY(40px)')).toEqual({ x: 0, y: 40 })
    expect(translateOf('translate(-30px, 0px) scale(1)')).toEqual({ x: -30, y: 0 })
    expect(translateOf('matrix(1, 0, 0, 1, 0, 24)')).toEqual({ x: 0, y: 24 })
    expect(translateOf('none')).toBeNull()
    expect(translateOf('scale(0.5)')).toBeNull()
    expect(translateOf('translateX(10%)')).toBeNull()
  })
})

describe('enterChoice and exitChoice', () => {
  it('turns reveal fragment styles into rise, fade and zoom', () => {
    expect(enterChoice(['fragment', 'fade-up'], undefined, true)).toEqual({ clip: 'fly-in', params: { direction: 'bottom', distance: 40 } })
    expect(enterChoice(['fragment'], undefined, true)).toEqual({ clip: 'fade-in' })
    expect(enterChoice(['fragment', 'grow'], undefined, true)).toEqual({ clip: 'zoom-in' })
    expect(exitChoice(['fragment', 'fade-out'], undefined, true)).toEqual({ clip: 'fade-out' })
  })
  it('reads the CSS transition that ran: opacity is fade, opacity and a move is rise, anything else is appear', () => {
    expect(enterChoice(['pill'], ran(['opacity']), false)).toEqual({ clip: 'fade-in', ms: 400, ease: 'slowDown' })
    expect(enterChoice([], ran(['opacity', 'transform'], { transform: 'translateY(24px)' }), false)).toEqual({ clip: 'fly-in', params: { direction: 'bottom', distance: 24 }, ms: 400, ease: 'slowDown' })
    expect(enterChoice([], ran(['opacity', 'transform'], { transform: 'matrix(1, 0, 0, 1, -50, 0)' }), false).params).toEqual({ direction: 'left', distance: 50 })
    expect(enterChoice([], ran(['background-color']), false)).toEqual({ clip: 'appear' })
    expect(enterChoice([], ran(['opacity', 'transform'], { transform: 'scale(0.8)' }), false)).toEqual({ clip: 'appear' })
    expect(enterChoice(['fragment'], undefined, false)).toEqual({ clip: 'appear' })
    expect(exitChoice([], ran(['opacity', 'transform'], {}, { transform: 'translateY(-30px)' }), false).params).toEqual({ direction: 'top', distance: 30 })
    expect(exitChoice([], undefined, false)).toEqual({ clip: 'disappear' })
  })
})

// ---- whole slides -----------------------------------------------------------------------

describe('stepsToBeats', () => {
  const places = (entries: [string, StepPlace][]): Map<string, StepPlace> => new Map(entries)

  it('makes one beat per press, with enter and exit clips on objects at any depth', () => {
    const slide = slideOf([el('h2', undefined, 'T'), el('div', 'row', el('div', 'card a', 'A'), el('div', 'card b', 'B'))], [
      step({ shown: ['1/0'], ran: { '1/0': ran(['opacity']) } }),
      step({ shown: ['1/1'], hidden: ['0'] })
    ])
    const p = places([['0', { kind: 'object', id: 'h', classes: [] }], ['1', { kind: 'object', id: 'row', classes: ['row'] }], ['1/0', { kind: 'object', id: 'a', classes: ['card', 'a'] }], ['1/1', { kind: 'object', id: 'b', classes: ['card', 'b'] }]])
    const r = stepsToBeats(slide, 'slide-1', p, { reveal: false })
    expect(r.beats.map((b) => b.id)).toEqual(['slide-1-click-1', 'slide-1-click-2'])
    expect(summary(r)).toEqual([['a:fade-in'], ['b:appear', 'h:disappear']])
    expect(r.beats[0]!.items[0]).toMatchObject({ ms: 400, ease: 'slowDown', at: 0 })
    expect(r.left).toEqual([])
  })

  it('folds the class change that shows an element into its enter clip, and keeps its shown classes', () => {
    const slide = slideOf([el('p', 'later shown', 'x')], [step({ shown: ['0'], classes: [{ path: '0', added: ['shown'], removed: [] }] })])
    const r = stepsToBeats(slide, 's', places([['0', { kind: 'object', id: 'p', classes: ['later', 'shown'] }]]), { reveal: false })
    expect(summary(r)).toEqual([['p:appear']])
    expect(r.classes.has('p')).toBe(false)
  })

  it('keeps the classes an element had before the press that hides it', () => {
    const slide = slideOf([el('p', 'note gone', 'x')], [step({ hidden: ['0'], classes: [{ path: '0', added: ['gone'], removed: [] }] })])
    const r = stepsToBeats(slide, 's', places([['0', { kind: 'object', id: 'p', classes: ['note', 'gone'] }]]), { reveal: false })
    expect(summary(r)).toEqual([['p:disappear']])
    expect(r.classes.get('p')).toEqual(['note'])
  })

  it('turns other class changes into classes clips and starts the object without them', () => {
    const slide = slideOf([el('div', 'box on big', 'x')], [
      step({ classes: [{ path: '0', added: ['on'], removed: ['off'] }] }),
      step({ classes: [{ path: '0', added: ['big'], removed: [] }] })
    ])
    const r = stepsToBeats(slide, 's', places([['0', { kind: 'object', id: 'box', classes: ['box', 'on', 'big'] }]]), { reveal: false })
    expect(summary(r)).toEqual([['box:classes {"add":"on","remove":"off"}'], ['box:classes {"add":"big","remove":""}']])
    expect(r.classes.get('box')).toEqual(['box', 'off'])
  })

  it('makes a list whose items come in one per press show its paragraphs one by one', () => {
    const slide = slideOf([el('ul', undefined, el('li', undefined, '1'), el('li', undefined, '2'), el('li', undefined, '3'))], [step({ shown: ['0/0'] }), step({ shown: ['0/1'] }), step({ shown: ['0/2'] })])
    const p = places([['0', { kind: 'object', id: 'list', classes: [] }], ...[0, 1, 2].map((index): [string, StepPlace] => [`0/${index}`, { kind: 'paragraph', owner: 'list', index, of: 3 }])])
    const r = stepsToBeats(slide, 's', p, { reveal: false })
    expect(summary(r)).toEqual([['list:appear'], [], []])
    expect([...r.oneByOne]).toEqual(['list'])
  })

  it('leaves out, and names, what it cannot show; moves in a flow layout need nothing', () => {
    const slide = slideOf([el('p', undefined, 'a ', el('span', 'hl', 'b')), el('ul', undefined, el('li', undefined, '1'), el('li', undefined, '2'))], [
      step({ shown: ['0/0'], moved: ['1'] }),
      step({ shown: ['1/1'] }),
      step({ shown: ['1/0'] })
    ])
    const p = places([['0', { kind: 'object', id: 'p', classes: [] }], ['1', { kind: 'object', id: 'list', classes: [] }], ['1/0', { kind: 'paragraph', owner: 'list', index: 0, of: 2 }], ['1/1', { kind: 'paragraph', owner: 'list', index: 1, of: 2 }]])
    const r = stepsToBeats(slide, 's', p, { reveal: false })
    expect(summary(r)).toEqual([[], [], []])
    expect(r.left).toEqual([{ why: INSIDE, path: '0/0' }, { why: LIST_ORDER, path: '1' }])
    expect(nameOf(slide, '1')).toBe('the list “1 2”')
    expect(nameOf(slide, '0/0')).toBe('the <span> “b”')
  })

  it('names a placed element that the deck’s code moved, unless a class change moved it', () => {
    const slide = slideOf([el('div', 'dot'), el('div', 'wrap', el('div', 'arrow'))], [step({ moved: ['0'] }), step({ moved: ['1/0'], classes: [{ path: '1', added: ['go'], removed: [] }] })])
    slide.elements.forEach((e) => { e.position = 'absolute' })
    const p = places([['0', { kind: 'object', id: 'dot', classes: ['dot'] }], ['1', { kind: 'object', id: 'wrap', classes: ['wrap', 'go'] }], ['1/0', { kind: 'object', id: 'arrow', classes: ['arrow'] }]])
    const r = stepsToBeats(slide, 's', p, { reveal: false })
    expect(summary(r)).toEqual([[], ['wrap:classes {"add":"go","remove":""}']])
    expect(r.left).toEqual([{ why: MOVED_BY_CODE, path: '0' }])
  })

  it('reports reveal’s current-item highlight only when the deck styles it', () => {
    const slide = slideOf([el('p', 'fragment visible current-fragment', 'x')], [step({ shown: ['0'], classes: [{ path: '0', added: ['visible', 'current-fragment'], removed: [] }] })])
    const p = places([['0', { kind: 'object', id: 'p', classes: ['fragment', 'visible', 'current-fragment'] }]])
    expect(stepsToBeats(slide, 's', p, { reveal: true }).left).toEqual([])
    expect(stepsToBeats(slide, 's', p, { reveal: true, styledCurrent: currentFragmentStyler('.fragment.highlight-current-red.current-fragment { color: red }') }).left).toEqual([])
    const r = stepsToBeats(slide, 's', p, { reveal: true, styledCurrent: currentFragmentStyler('.reveal .slides .fragment.current-fragment { outline: 2px solid }') })
    expect(r.left).toEqual([{ why: CURRENT_HIGHLIGHT, path: '0' }])
    expect(r.classes.get('p')).toEqual(['fragment', 'visible'])
  })

  it('leaves alone an element that shows and hides more than once', () => {
    const slide = slideOf([el('p', undefined, 'x')], [step({ shown: ['0'] }), step({ hidden: ['0'] }), step({ shown: ['0'] })])
    const r = stepsToBeats(slide, 's', places([['0', { kind: 'object', id: 'p', classes: [] }]]), { reveal: false })
    expect(summary(r)).toEqual([[], [], []])
    expect(r.left).toEqual([{ why: SHOWS_TWICE, path: '0' }])
  })

  it('has no beats for a slide without steps', () => {
    expect(stepsToBeats(slideOf([el('p', undefined, 'x')], []), 's', new Map(), { reveal: false }).beats).toEqual([])
    expect(stepsToBeats({ ...slideOf([], []), steps: null }, 's', new Map(), { reveal: false }).beats).toEqual([])
  })
})

describe('mapCapturedDeck with recorded presses', () => {
  it('maps a reveal slide: fragments one by one, a highlight as a class change, bookkeeping classes dropped', () => {
    // As captured from design/html-study/samples/a-reveal (slide 2).
    const slide = slideOf([
      el('h2', undefined, 'Fragments'),
      el('ul', undefined, el('li', 'fragment visible', 'one'), el('li', 'fragment visible', 'two'), el('li', 'fragment fade-up visible', 'three')),
      el('div', 'callout fragment highlight-red visible current-fragment', el('b', undefined, 'Note'))
    ], [
      step({ shown: ['1/0'], classes: [{ path: '1/0', added: ['visible', 'current-fragment'], removed: [] }] }),
      step({ shown: ['1/1'], classes: [{ path: '1/0', added: [], removed: ['current-fragment'] }, { path: '1/1', added: ['visible', 'current-fragment'], removed: [] }] }),
      step({ shown: ['1/2'], classes: [{ path: '1/1', added: [], removed: ['current-fragment'] }, { path: '1/2', added: ['visible', 'current-fragment'], removed: [] }] }),
      step({ classes: [{ path: '1/2', added: [], removed: ['current-fragment'] }, { path: '2', added: ['visible', 'current-fragment'], removed: [] }] })
    ])
    const { deck, report } = mapCapturedDeck(deckOf(slide, 'reveal.js'))
    const s = deck.slides[0]!
    const [, list, callout] = s.components
    expect(list).toMatchObject({ type: 'text', props: { reveal: 'paragraphs' } })
    expect(callout!.html?.classes).toEqual(['callout', 'fragment', 'highlight-red'])
    expect(summary(s)).toEqual([[`${list!.id}:fade-in`], [], [], [`${callout!.id}:classes {"add":"visible","remove":""}`]])
    expect(report.clicks).toEqual({ beats: 4, animations: 2, interactions: [], triggers: 0, left: ['Slide 1, the list “one two three”: its items came in with different effects; all now use the first item’s.'] })
    expect(report.notMapped).toContain(report.clicks.left[0])
  })

  it('maps a generic deck and says nothing is left out when everything fits', () => {
    const slide = slideOf([el('h2', undefined, 'T'), el('p', 'pill later shown', 'Later')], [step({ shown: ['1'], classes: [{ path: '1', added: ['shown'], removed: [] }], ran: { '1': ran(['opacity', 'transform'], { transform: 'translateY(20px)' }) } })])
    const { deck, report } = mapCapturedDeck(deckOf(slide))
    const pill = deck.slides[0]!.components[1]!
    expect(pill.html?.classes).toEqual(['pill', 'later', 'shown'])
    expect(summary(deck.slides[0]!)).toEqual([[`${pill.id}:fly-in {"direction":"bottom","distance":20}`]])
    expect(report.notMapped.some((x) => /click/i.test(x))).toBe(false)
  })
})

// ---- the model (spec I 8): classes clip and nested targets -------------------------------------

describe('clicks on objects of an imported slide', () => {
  const imported = (): Slide =>
    ({
      id: 's1',
      background: { kind: 'theme' },
      notes: '',
      layout: null,
      showFooter: false,
      root: { html: { tag: 'section' }, arrange: 'flow', box: { x: 0, y: 0, w: 1600, h: 900 } },
      frame: 'f1',
      components: [
        { id: 'row', type: 'group', layout: { x: 0, y: 0, w: 800, h: 200 }, html: { tag: 'div', classes: ['row'] }, props: { arrange: 'flow' }, children: [
          { id: 'card', type: 'html', layout: { x: 0, y: 0, w: 300, h: 200 }, html: { tag: 'div', classes: ['card'] }, props: { code: 'A' } },
          { id: 'native', type: 'shape', layout: { x: 400, y: 0, w: 100, h: 100 }, props: {} }
        ] }
      ],
      beats: [
        { id: 'c1', items: [{ id: 'i1', target: 'card', clip: 'fade-in', at: 0 }] },
        { id: 'c2', items: [{ id: 'i2', target: 'card', clip: 'classes', at: 0, params: { add: 'open big', remove: 'card' } }] }
      ]
    }) as unknown as Slide

  it('animates an object inside a group, and applies class changes from their click on', () => {
    const s = imported()
    expect(motionProblem(s, NO_LIB)).toBeNull()
    expect([isVisibleAt(s, 'card', 0), isVisibleAt(s, 'card', 1)]).toEqual([false, true])
    expect(objectAt(s, 'card', 1)!.html!.classes).toEqual(['card'])
    expect(objectAt(s, 'card', 2)!.html!.classes).toEqual(['open', 'big'])
    const view = viewAt(s, 2).components[0]!
    expect(view.type === 'group' && view.children[0]!.html!.classes).toEqual(['open', 'big'])
  })

  it('still refuses SciStage’s own objects inside a group, and moves of objects a flow layout places', () => {
    const s = imported()
    expect(motionProblem({ ...s, beats: [{ id: 'c1', items: [{ id: 'i1', target: 'native', clip: 'appear', at: 0 }] }] }, NO_LIB)).toMatch(/not an object of this slide/)
    expect(motionProblem({ ...s, beats: [{ id: 'c1', items: [{ id: 'i1', target: 'card', clip: 'change', at: 0, set: { 'layout.x': 40 } }] }] }, NO_LIB)).toMatch(/placed by the layout of its group/)
  })

  it('keeps the animations of an imported object that stays inside its group', () => {
    const s = imported()
    const after = { ...s, components: s.components.map((c) => ({ ...c })) }
    expect(settleMotion(s, after).beats).toEqual(s.beats)
    expect(dropOrphans(s).beats).toEqual(s.beats)
  })

  it('does not offer the classes clip in the list of effects, and reads its knobs as text', () => {
    const def = clipDef('classes', NO_LIB)!
    expect([def.kind, def.importOnly, def.ms]).toEqual(['change', true, 0])
    expect(paramOf(def, { add: 'a b' }, 'add')).toBe('a b')
    expect(paramOf(def, {}, 'remove')).toBe('')
  })

  it('is saved as format 7 or later, which an older SciStage refuses', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(NESTED_TARGETS_FORMAT)
    const r = parseDeck(JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, title: 'x', slides: [] }))
    expect(r.ok).toBe(false)
  })

  it('makes a deck that passes the click rules from a real reveal capture shape', () => {
    const slide = slideOf([el('div', 'row', el('p', 'fragment visible', 'a'), el('p', 'box on', 'b'))], [
      step({ shown: ['0/0'], classes: [{ path: '0/0', added: ['visible'], removed: [] }] }),
      step({ classes: [{ path: '0/1', added: ['on'], removed: [] }] })
    ])
    const { deck } = mapCapturedDeck(deckOf(slide, 'reveal.js'))
    const s = deck.slides[0]!
    expect(s.components[0]!.type).toBe('group')
    expect(summary(s).map((b) => b.map((x) => x.split(':')[1]!.split(' ')[0]))).toEqual([['fade-in'], ['classes']])
    expect(motionProblem(s, NO_LIB)).toBeNull()
    expect(deck.schemaVersion).toBe(SCHEMA_VERSION)
  })
})

describe('click interactions (spec A3 6: they become click triggers)', () => {
  const card = (): ReturnType<typeof slideOf> => slideOf([el('div', 'cards', el('div', 'card', el('b', undefined, 'robot dog'), el('p', 'ans', 'It learns to fall')))], [])
  it('a toggled class becomes a toggle click trigger with a class change, on the card inside its group', () => {
    const slide = card()
    slide.clicks = [{ path: '0/0', diff: step({ classes: [{ path: '0/0', added: ['open'], removed: [] }], shown: ['0/0/1'], hidden: [] }), toggles: true }]
    const { report, deck } = mapCapturedDeck(deckOf(slide))
    const s = deck.slides[0]!
    const group = s.components[0]!
    if (group.type !== 'group') throw new Error('the cards are a group')
    const cardId = group.children[0]!.id
    expect(s.triggers).toEqual([{ id: `${cardId}-clicked`, on: { click: cardId }, mode: 'toggle', items: [{ id: `${cardId}-clicked-classes`, target: cardId, clip: 'classes', at: 0, params: { add: 'open', remove: '' } }] }])
    expect(triggerProblem(s, deck)).toBeNull()
    expect(report.clicks.triggers).toBe(1)
    expect(report.clicks.interactions).toEqual([])
    expect(report.notMapped.join('\n')).not.toMatch(/clicked/)
    expect(s.beats).toEqual([])
  })
  it('a click that does not go back on a second click is named in the report, not kept', () => {
    const slide = card()
    slide.clicks = [{ path: '0/0', diff: step({ classes: [{ path: '0/0', added: ['open'], removed: [] }] }), toggles: false }]
    const { report, deck } = mapCapturedDeck(deckOf(slide))
    expect(deck.slides[0]!.triggers).toBeUndefined()
    expect(report.clicks.interactions).toEqual(['Slide 1, the <div> “robot dog It learns to fall”: adds the class open when clicked; not kept, because a second click does not put it back.'])
    expect(report.notMapped).toContain(report.clicks.interactions[0])
  })
  it('a click that shows something outside what changed classes is not kept', () => {
    const slide = slideOf([el('div', 'card', el('b', undefined, 'robot dog')), el('p', 'ans', 'It learns to fall')], [])
    slide.clicks = [{ path: '0', diff: step({ classes: [{ path: '0', added: ['open'], removed: [] }], shown: ['1'] }), toggles: true }]
    const { report, deck } = mapCapturedDeck(deckOf(slide))
    expect(deck.slides[0]!.triggers).toBeUndefined()
    expect(report.clicks.interactions[0]).toMatch(/not kept, because it does more than change classes\.$/)
  })
})

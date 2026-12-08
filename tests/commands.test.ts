import { describe, expect, it } from 'vitest'
import { COMMAND_IDS, commands, describeCommands, runCommand, type CommandId } from '@core/commands'
import { Deck, parseDeck, serializeDeck, type Component, type Deck as DeckT } from '@core/schema'
import { boundsOf } from '@core/geometry'
import { CLEAN_DARK } from '@core/theme'

const raw = {
  schemaVersion: 1,
  title: 'Commands',
  slides: [
    {
      id: 'slide-1',
      components: [
        { id: 'a', type: 'shape', layout: { x: 100, y: 100, w: 200, h: 100 }, props: {} },
        { id: 'b', type: 'shape', layout: { x: 500, y: 300, w: 200, h: 100 }, props: {} },
        { id: 'c', type: 'text', layout: { x: 1000, y: 800, w: 400, h: 100 }, props: { fontSize: 40 } },
        { id: 'l', type: 'line', props: { points: [[0, 0], [100, 50]] } },
        {
          id: 'g',
          type: 'group',
          layout: { x: 1000, y: 100, w: 300, h: 100 },
          children: [
            { id: 'g1', type: 'shape', layout: { x: 0, y: 0, w: 100, h: 100 }, props: {} },
            { id: 'g2', type: 'shape', layout: { x: 200, y: 0, w: 100, h: 100 }, props: {} }
          ]
        }
      ]
    },
    { id: 'slide-2', components: [] }
  ]
}
const parsed = parseDeck(JSON.stringify(raw))
if (!parsed.ok) throw new Error(parsed.error)
const deck = parsed.deck
const before = serializeDeck(deck)

/** Run a command that must work: the result is a valid presentation that can be saved and opened, and the input is untouched. */
function ok<K extends CommandId>(id: K, params: Parameters<typeof runCommand<K>>[2], from: DeckT = deck) {
  const r = runCommand(from, id, params)
  if (!r.ok) throw new Error(r.error)
  expect(Deck.safeParse(r.deck).success).toBe(true)
  expect(parseDeck(serializeDeck(r.deck)).ok).toBe(true)
  expect(serializeDeck(deck)).toBe(before)
  return r
}
/** Run a command that must be refused, with a readable reason. */
function refused(id: string, params: unknown, reason: RegExp, from: DeckT = deck): void {
  const r = runCommand(from, id, params)
  expect(r.ok, `${id} ${JSON.stringify(params)}`).toBe(false)
  if (!r.ok) expect(r.error).toMatch(reason)
  expect(serializeDeck(from)).toBe(from === deck ? before : serializeDeck(from))
}
const obj = (d: DeckT, id: string, slide = 0): Component => {
  const all = d.slides[slide]!.components.flatMap((c) => (c.type === 'group' ? [c, ...c.children] : [c]))
  return all.find((c) => c.id === id)!
}
const order = (d: DeckT): string[] => d.slides[0]!.components.map((c) => c.id)

describe('the registry', () => {
  it('has a title and a parameter schema for every command', () => {
    const list = describeCommands()
    expect(list.map((c) => c.id)).toEqual(COMMAND_IDS)
    expect(COMMAND_IDS).toEqual(expect.arrayContaining(['slides.add', 'slides.delete', 'slides.move', 'slides.duplicate', 'slides.set', 'objects.add', 'objects.update', 'objects.delete', 'objects.reorder', 'objects.align', 'objects.distribute', 'objects.group', 'objects.ungroup', 'deck.setTheme', 'deck.set']))
    for (const c of list) {
      expect(c.title.length, c.id).toBeGreaterThan(2)
      expect((c.params as { type?: string }).type, c.id).toBe('object')
      expect(commands[c.id].title).toBe(c.title)
    }
  })
  it('refuses unknown commands and wrong parameters without changing anything', () => {
    refused('objects.explode', {}, /no command called "objects.explode"/)
    refused('toString', {}, /no command/)
    refused('slides.delete', {}, /slideId/)
    refused('slides.delete', null, /slides.delete/)
    refused('objects.move', { slideId: 'slide-1', ids: [], dx: 1, dy: 1 }, /ids/)
    refused('objects.move', { slideId: 'slide-1', ids: ['a'], dx: 'far', dy: 1 }, /dx/)
  })
})

describe('slide commands', () => {
  it('slides.add', () => {
    const r = ok('slides.add', { afterSlideId: 'slide-1', layout: 'blank' })
    expect(r.deck.slides.map((s) => s.id)).toEqual(['slide-1', 'slide-3', 'slide-2'])
    expect(r.result).toEqual({ slideId: 'slide-3', index: 1, placeholders: {} })
    expect(r.title).toBe('Add slide')
    const end = ok('slides.add', {})
    expect(end.result.index).toBe(2)
    expect(end.deck.slides[2]!.components.length).toBeGreaterThan(0)
    // The layout's empty boxes, by their part, so one batch can fill them ("$1.placeholders.title").
    const parts = end.deck.slides[2]!.components.map((c) => [(c as { role?: string }).role, c.id])
    expect(end.result.placeholders).toEqual(Object.fromEntries(parts))
    expect(Object.keys(end.result.placeholders)).toEqual(['title', 'body'])
    expect(ok('slides.add', { layout: 'two' }).result.placeholders).toEqual(expect.objectContaining({ title: expect.any(String), body: expect.any(String), body2: expect.any(String) }))
    refused('slides.add', { afterSlideId: 'nope' }, /no slide with the id "nope"/)
    refused('slides.add', { layout: 'fancy' }, /layout/)
  })
  it('slides.delete', () => {
    const r = ok('slides.delete', { slideId: 'slide-2' })
    expect(r.deck.slides.map((s) => s.id)).toEqual(['slide-1'])
    expect(r.result.index).toBe(0)
    refused('slides.delete', { slideId: 'slide-1' }, /at least one slide/, r.deck)
    refused('slides.delete', { slideId: 'nope' }, /no slide/)
  })
  it('slides.move', () => {
    const r = ok('slides.move', { slideId: 'slide-2', toIndex: 0 })
    expect(r.deck.slides.map((s) => s.id)).toEqual(['slide-2', 'slide-1'])
    refused('slides.move', { slideId: 'slide-2', toIndex: 2 }, /only 2 slides/)
    refused('slides.move', { slideId: 'slide-2', toIndex: -1 }, /toIndex/)
  })
  it('slides.duplicate gives everything new ids, inside groups too', () => {
    const r = ok('slides.duplicate', { slideId: 'slide-1' })
    expect(r.result).toEqual({ slideId: 'slide-3', index: 1 })
    const copy = r.deck.slides[1]!
    expect(copy.components.length).toBe(5)
    const group = copy.components.find((c) => c.type === 'group')!
    expect(group.type === 'group' && group.children.map((c) => c.id).some((id) => ['g1', 'g2'].includes(id))).toBe(false)
  })
  it('slides.duplicate copies click triggers onto the copied objects', () => {
    const withTriggers = ok('triggers.setClick', { slideId: 'slide-1', objectId: 'a', mode: 'toggle', items: [{ target: 'b', clip: 'fade-in' }] }).deck
    const opens = ok('triggers.setOpen', { slideId: 'slide-1', loop: true, items: [{ target: 'g', clip: 'pulse' }] }, withTriggers).deck
    const r = ok('slides.duplicate', { slideId: 'slide-1' }, opens)
    const copy = r.deck.slides[1]!
    const id = (i: number) => copy.components[i]!.id
    expect(copy.triggers).toEqual([
      { ...r.deck.slides[0]!.triggers![0]!, on: { click: id(0) }, items: [{ ...r.deck.slides[0]!.triggers![0]!.items[0]!, target: id(1) }] },
      { ...r.deck.slides[0]!.triggers![1]!, items: [{ ...r.deck.slides[0]!.triggers![1]!.items[0]!, target: id(4) }] }
    ])
    expect(r.deck.slides[0]).toBe(opens.slides[0])
  })
  it('slides.set', () => {
    const r = ok('slides.set', { slideId: 'slide-2', notes: 'Say hello', background: { kind: 'color', color: '#102030' } })
    expect(r.deck.slides[1]!.notes).toBe('Say hello')
    expect(r.deck.slides[1]!.background).toEqual({ kind: 'color', color: '#102030' })
    expect(ok('slides.set', { slideId: 'slide-2', notes: 'Only notes' }, r.deck).deck.slides[1]!.background).toEqual({ kind: 'color', color: '#102030' })
    refused('slides.set', { slideId: 'slide-2', background: { kind: 'sparkles' } }, /background/)
  })
  it('slides.set can give every slide the same background, and never copies notes', () => {
    const one = ok('slides.set', { slideId: 'slide-2', notes: 'Mine', background: { kind: 'color', color: '#102030' } })
    expect(one.deck.slides[0]!.background).not.toEqual({ kind: 'color', color: '#102030' })
    // Without a background of its own, the command spreads the one the slide already has.
    const all = ok('slides.set', { slideId: 'slide-2', backgroundOnAllSlides: true }, one.deck)
    expect(all.deck.slides.every((x) => x.background.kind === 'color' && x.background.color === '#102030')).toBe(true)
    expect(all.deck.slides.map((x) => x.notes)).toEqual(one.deck.slides.map((x) => x.notes))
    const given = ok('slides.set', { slideId: 'slide-1', backgroundOnAllSlides: true, background: { kind: 'theme' } }, all.deck)
    expect(given.deck.slides.every((x) => x.background.kind === 'theme')).toBe(true)
  })
  it('objects.update sets and clears the name of an object', () => {
    const id = 'a'
    const slideId = 'slide-1'
    const named = ok('objects.update', { slideId, ids: [id], patch: [{ path: 'name', value: 'Main title' }] })
    expect(obj(named.deck, id).name).toBe('Main title')
    refused('objects.update', { slideId, ids: [id], patch: [{ path: 'name', value: 'x'.repeat(81) }] }, /name/, named.deck)
    refused('objects.update', { slideId, ids: [id], patch: [{ path: 'name.first', value: 'x' }] }, /not a property path/, named.deck)
  })
})

describe('object commands', () => {
  it('objects.add assigns ids and avoids sitting exactly on another object', () => {
    const r = ok('objects.add', { slideId: 'slide-1', objects: [{ id: 'a', type: 'shape', layout: { x: 100, y: 100, w: 50, h: 50 }, props: {} }, { type: 'latex', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { latex: 'x' } }] })
    expect(r.result.ids).toEqual(['shape-1', 'eq-1'])
    expect(boundsOf(obj(r.deck, 'shape-1'))).toMatchObject({ x: 140, y: 140 })
    expect(boundsOf(obj(r.deck, 'eq-1'))).toMatchObject({ x: 40, y: 40 })
    expect(order(r.deck).slice(-2)).toEqual(['shape-1', 'eq-1'])
    const exact = ok('objects.add', { slideId: 'slide-1', avoidOverlap: false, objects: [{ type: 'shape', layout: { x: 100, y: 100, w: 50, h: 50 }, props: {} }] })
    expect(boundsOf(obj(exact.deck, 'shape-1'))).toMatchObject({ x: 100, y: 100 })
    // A group from outside: its children get new ids as well.
    const g = ok('objects.add', { slideId: 'slide-2', objects: [{ type: 'group', layout: { x: 0, y: 0, w: 10, h: 10 }, children: [{ id: 'a', type: 'shape', layout: { x: 0, y: 0, w: 10, h: 10 }, props: {} }] }] })
    const made = g.deck.slides[1]!.components[0]!
    expect(made.type === 'group' && made.children[0]!.id).toBe('shape-1')
    // Inside a group: the group grows around its children.
    const inside = ok('objects.add', { slideId: 'slide-1', groupId: 'g', objects: [{ type: 'shape', layout: { x: 300, y: 0, w: 100, h: 100 }, props: {} }] })
    expect(boundsOf(obj(inside.deck, 'g')).w).toBe(400)
    refused('objects.add', { slideId: 'slide-1', objects: [{ type: 'image', props: { src: 'assets/a.png' } }] }, /Object 1 does not fit the format: layout/)
    refused('objects.add', { slideId: 'slide-1', objects: [{ type: 'hologram' }] }, /type/)
    refused('objects.add', { slideId: 'slide-1', groupId: 'a', objects: [{ type: 'shape', layout: { x: 0, y: 0, w: 1, h: 1 }, props: {} }] }, /no group with the id "a"/)
  })
  it('a shape with stroke: null has no outline (width 0), on add and on update', () => {
    const r = ok('objects.add', { slideId: 'slide-1', objects: [{ type: 'shape', layout: { x: 600, y: 600, w: 50, h: 50 }, props: { stroke: null } }] })
    const made = obj(r.deck, r.result.ids[0]!)
    expect(made.type === 'shape' && made.props.stroke.width).toBe(0)
    const u = ok('objects.update', { slideId: 'slide-1', ids: ['a'], patch: [{ path: 'props.stroke', value: null }] })
    const a = obj(u.deck, 'a')
    expect(a.type === 'shape' && a.props.stroke.width).toBe(0)
  })
  it('objects.update sets properties by path on every object listed', () => {
    const r = ok('objects.update', { slideId: 'slide-1', ids: ['a', 'b'], patch: [{ path: 'props.fill', value: '#00ff00' }, { path: 'layout.x', value: 40 }, { path: 'props.stroke.width', value: 5 }] })
    for (const id of ['a', 'b']) {
      const c = obj(r.deck, id)
      expect(c.type === 'shape' && [c.props.fill, c.layout.x, c.props.stroke.width]).toEqual(['#00ff00', 40, 5])
    }
    expect(r.title).toBe('Change objects')
    // A line through its box, and a child of a group.
    const line = ok('objects.update', { slideId: 'slide-1', ids: ['l'], patch: [{ path: 'layout.x', value: 50 }] })
    expect(boundsOf(obj(line.deck, 'l'))).toMatchObject({ x: 50, y: 0, w: 100 })
    const child = ok('objects.update', { slideId: 'slide-1', groupId: 'g', ids: ['g2'], patch: [{ path: 'layout.x', value: 300 }] })
    expect(boundsOf(obj(child.deck, 'g')).w).toBe(400)
    refused('objects.update', { slideId: 'slide-1', ids: ['a', 'c'], patch: [{ path: 'props.fill', value: '#000000' }] }, /"c" \(text\) has no property "props.fill"/)
    refused('objects.update', { slideId: 'slide-1', ids: ['a'], patch: [{ path: 'props.opacity', value: 7 }] }, /props.opacity/)
    refused('objects.update', { slideId: 'slide-1', ids: ['a'], patch: [{ path: 'id', value: 'b' }] }, /not a property path/)
    refused('objects.update', { slideId: 'slide-1', ids: ['a'], patch: [{ path: 'layout.w', value: -5 }] }, /layout.w/)
    refused('objects.update', { slideId: 'slide-1', ids: ['zz'], patch: [{ path: 'layout.x', value: 1 }] }, /No object with the id "zz"/)
    refused('objects.update', { slideId: 'slide-1', ids: ['g1'], patch: [{ path: 'layout.x', value: 1 }] }, /No object with the id "g1"/)
  })
  it('objects.replace swaps in whole objects', () => {
    const a = obj(deck, 'a')
    const r = ok('objects.replace', { slideId: 'slide-1', objects: [{ ...a, layout: { x: 1, y: 2, w: 3, h: 4 } }] })
    expect(boundsOf(obj(r.deck, 'a'))).toEqual({ x: 1, y: 2, w: 3, h: 4 })
    expect(order(r.deck)).toEqual(order(deck))
    refused('objects.replace', { slideId: 'slide-1', objects: [{ ...a, id: 'new' }] }, /No object with the id "new"/)
    refused('objects.replace', { slideId: 'slide-1', objects: [{ ...obj(deck, 'c'), id: 'a' }] }, /"a" is a shape and cannot become a text/)
    refused('objects.replace', { slideId: 'slide-1', objects: [{ ...a, layout: { x: 0, y: 0, w: 0, h: 4 } }] }, /"a" does not fit the format: layout.w/)
    // An id that is already used elsewhere must not get in through a group's children.
    const g = obj(deck, 'g')
    refused('objects.replace', { slideId: 'slide-1', objects: [{ ...g, children: [{ ...a }, { ...a, id: 'g2' }] }] }, /the id "a" would be used twice/)
  })
  it('objects.move', () => {
    const r = ok('objects.move', { slideId: 'slide-1', ids: ['a', 'l'], dx: 10, dy: -5 })
    expect(boundsOf(obj(r.deck, 'a'))).toMatchObject({ x: 110, y: 95 })
    expect(boundsOf(obj(r.deck, 'l'))).toMatchObject({ x: 10, y: -5 })
    expect(r.title).toBe('Move objects')
  })
  it('objects.delete, and a group left empty goes too', () => {
    expect(order(ok('objects.delete', { slideId: 'slide-1', ids: ['a', 'l'] }).deck)).toEqual(['b', 'c', 'g'])
    expect(order(ok('objects.delete', { slideId: 'slide-1', groupId: 'g', ids: ['g1', 'g2'] }).deck)).toEqual(['a', 'b', 'c', 'l'])
    refused('objects.delete', { slideId: 'slide-1', ids: ['a', 'nope'] }, /"nope"/)
  })
  it('objects.reorder', () => {
    expect(order(ok('objects.reorder', { slideId: 'slide-1', ids: ['a'], to: 'front' }).deck)).toEqual(['b', 'c', 'l', 'g', 'a'])
    expect(order(ok('objects.reorder', { slideId: 'slide-1', ids: ['g'], to: 'back' }).deck)).toEqual(['g', 'a', 'b', 'c', 'l'])
    expect(order(ok('objects.reorder', { slideId: 'slide-1', ids: ['a'], to: 'forward' }).deck)).toEqual(['b', 'a', 'c', 'l', 'g'])
    expect(order(ok('objects.reorder', { slideId: 'slide-1', ids: ['c'], to: 'backward' }).deck)).toEqual(['a', 'c', 'b', 'l', 'g'])
    refused('objects.reorder', { slideId: 'slide-1', ids: ['a'], to: 'sideways' }, /to/)
  })
  it('objects.align: several to each other, one to the slide, also inside a group', () => {
    const r = ok('objects.align', { slideId: 'slide-1', ids: ['a', 'b'], mode: 'left' })
    expect([boundsOf(obj(r.deck, 'a')).x, boundsOf(obj(r.deck, 'b')).x]).toEqual([100, 100])
    expect(boundsOf(obj(ok('objects.align', { slideId: 'slide-1', ids: ['a'], mode: 'right' }).deck, 'a')).x).toBe(1720)
    // g1 is 100 wide inside a group at x = 1000: centred on the slide it is at 910, so the group now starts there.
    const inside = ok('objects.align', { slideId: 'slide-1', groupId: 'g', ids: ['g1'], mode: 'center' })
    expect(boundsOf(obj(inside.deck, 'g')).x).toBe(910)
    expect(boundsOf(obj(inside.deck, 'g1')).x).toBe(0)
  })
  it('objects.distribute', () => {
    const r = ok('objects.distribute', { slideId: 'slide-1', ids: ['a', 'b', 'c'], axis: 'horizontal' })
    expect(['a', 'b', 'c'].map((id) => boundsOf(obj(r.deck, id)).x)).toEqual([100, 550, 1000])
    const v = ok('objects.distribute', { slideId: 'slide-1', ids: ['a', 'b', 'c'], axis: 'vertical' })
    expect(['a', 'b', 'c'].map((id) => boundsOf(obj(v.deck, id)).y)).toEqual([100, 450, 800])
    refused('objects.distribute', { slideId: 'slide-1', ids: ['a', 'b'], axis: 'horizontal' }, /ids/)
  })
  it('objects.group and objects.ungroup', () => {
    const r = ok('objects.group', { slideId: 'slide-1', ids: ['a', 'b'] })
    expect(order(r.deck)).toEqual(['group-1', 'c', 'l', 'g'])
    expect(r.result).toEqual({ id: 'group-1' })
    const back = ok('objects.ungroup', { slideId: 'slide-1', ids: ['group-1'] }, r.deck)
    expect(order(back.deck)).toEqual(order(deck))
    expect(back.result.ids).toEqual(['a', 'b'])
    expect(boundsOf(obj(back.deck, 'b'))).toEqual(boundsOf(obj(deck, 'b')))
    refused('objects.group', { slideId: 'slide-1', ids: ['a'] }, /ids/)
    refused('objects.group', { slideId: 'slide-1', ids: ['a', 'a'] }, /at least two different objects/)
    refused('objects.ungroup', { slideId: 'slide-1', ids: ['a'] }, /None of these objects is a group/)
  })
})

describe('deck commands', () => {
  it('deck.setTheme', () => {
    expect(ok('deck.setTheme', { theme: CLEAN_DARK }).deck.theme).toEqual(CLEAN_DARK)
    refused('deck.setTheme', { theme: { name: 'Half a theme' } }, /theme/)
    refused('deck.setTheme', {}, /theme/)
  })
  it('deck.set', () => {
    const r = ok('deck.set', { title: 'New title' })
    expect([r.deck.title, r.deck.footer.number]).toEqual(['New title', true])
    refused('deck.set', { title: '' }, /title/)
  })
  it('deck.set merges the footer and the controls into what is there', () => {
    const a = ok('deck.set', { footer: { text: 'Intro to Robotics' } }).deck
    expect(a.footer).toEqual({ text: 'Intro to Robotics', number: true, color: 'theme:muted' })
    const b = runCommand(a, 'deck.set', { footer: { number: false } })
    expect(b.ok && b.deck.footer).toEqual({ text: 'Intro to Robotics', number: false, color: 'theme:muted' })
    const c = ok('deck.set', { controls: { style: 'bar', progress: 'sections' } }).deck
    expect(c.controls).toMatchObject({ style: 'bar', progress: 'sections', show: 'move', position: 'bottom', count: true, buttons: { notes: true, fullscreen: true }, color: 'theme:accent1', custom: null })
    // A part of "buttons" leaves the other button as it was.
    const d = runCommand(c, 'deck.set', { controls: { buttons: { notes: false } } })
    expect(d.ok && d.deck.controls.buttons).toEqual({ notes: false, fullscreen: true })
    expect(d.ok && d.deck.controls.style).toBe('bar')
    refused('deck.set', { controls: { style: 'fancy' } }, /style/)
    refused('deck.set', { footer: { number: 'yes' } }, /number/)
    refused('deck.set', { slideNumbers: false, controls: { show: 'never' } }, /show/)
  })
  it('slides.set starts, renames and removes a section, and switches the footer', () => {
    const id = deck.slides[1]!.id
    const a = ok('slides.set', { slideId: id, section: '  Background ' }).deck
    expect(a.slides[1]!.section).toBe('Background')
    const b = runCommand(a, 'slides.set', { slideId: id, section: null })
    expect(b.ok && 'section' in b.deck.slides[1]!).toBe(false)
    const c = runCommand(a, 'slides.set', { slideId: id, section: '' })
    expect(c.ok && 'section' in c.deck.slides[1]!).toBe(false)
    expect(ok('slides.set', { slideId: id, showFooter: false }).deck.slides[1]!.showFooter).toBe(false)
    refused('slides.set', { slideId: id, section: 'x'.repeat(81) }, /section/)
  })
})

describe('groups inside groups', () => {
  // Group "g" of the fixture, grouped again with shape "b": outer → (b, inner "g" → g1, g2).
  const nested = (() => {
    const r = runCommand(deck, 'objects.group', { slideId: 'slide-1', ids: ['b', 'g'] })
    if (!r.ok) throw new Error(r.error)
    const outer = r.deck.slides[0]!.components.find((c) => c.id === r.result.id)!
    return { deck: r.deck, outer: outer.id, inner: 'g' }
  })()

  it('commands work inside a group that sits inside another group', () => {
    const r = ok('objects.move', { slideId: 'slide-1', groupId: nested.inner, ids: ['g1'], dx: -50, dy: 0 }, nested.deck)
    const outer = r.deck.slides[0]!.components.find((c) => c.id === nested.outer)!
    // The inner group grew to the left around the moved shape (it was at 1000 on the slide); the outer one starts at b (500).
    expect(boundsOf(outer).x).toBe(500)
    expect(inner_onSlide(r.deck)).toBe(950)
    const inner = outer.type === 'group' ? outer.children.find((c) => c.id === nested.inner)! : null
    expect(inner?.type === 'group' && boundsOf(inner.children.find((c) => c.id === 'g1')!).x).toBe(0)
  })

  const inner_onSlide = (d: DeckT): number => {
    const outer = d.slides[0]!.components.find((c) => c.id === nested.outer)!
    const inner = outer.type === 'group' ? outer.children.find((c) => c.id === nested.inner)! : null
    return boundsOf(outer).x + (inner ? boundsOf(inner).x : 0)
  }

  it('removing everything in the inner group removes that group, and keeps the outer one around what is left', () => {
    const r = ok('objects.delete', { slideId: 'slide-1', groupId: nested.inner, ids: ['g1', 'g2'] }, nested.deck)
    const outer = r.deck.slides[0]!.components.find((c) => c.id === nested.outer)!
    expect(outer.type === 'group' && outer.children.map((c) => c.id)).toEqual(['b'])
  })

  it('names an unknown group', () => {
    refused('objects.move', { slideId: 'slide-1', groupId: 'nope', ids: ['g1'], dx: 1, dy: 1 }, /no group/, nested.deck)
  })
})

describe('assets.relink', () => {
  const withMedia = (() => {
    const r = runCommand(deck, 'objects.add', {
      slideId: 'slide-2',
      objects: [
        { type: 'image', layout: { x: 0, y: 0, w: 100, h: 100 }, props: { src: 'assets/0000aaaa-old.png' } },
        { type: 'group', layout: { x: 0, y: 0, w: 10, h: 10 }, children: [{ id: 'x', type: 'image', layout: { x: 0, y: 0, w: 10, h: 10 }, props: { src: 'assets/0000aaaa-old.png' } }, { id: 'y', type: 'shape', layout: { x: 20, y: 0, w: 10, h: 10 }, props: {} }] }
      ]
    })
    if (!r.ok) throw new Error(r.error)
    const bg = runCommand(r.deck, 'slides.set', { slideId: 'slide-1', background: { kind: 'image', src: 'assets/0000aaaa-old.png', fit: 'cover' } })
    if (!bg.ok) throw new Error(bg.error)
    return bg.deck
  })()

  it('points every use at the new file, inside groups and backgrounds too', () => {
    const r = ok('assets.relink', { from: 'assets/0000aaaa-old.png', to: 'assets/1111bbbb-new.png' }, withMedia)
    expect(r.result.count).toBe(3)
    expect(serializeDeck(r.deck)).not.toContain('0000aaaa-old.png')
  })

  it('refuses a file nothing uses, and names that are not media files in assets/', () => {
    refused('assets.relink', { from: 'assets/2222cccc-none.png', to: 'assets/1111bbbb-new.png' }, /Nothing/, withMedia)
    refused('assets.relink', { from: '../secret.png', to: 'assets/1111bbbb-new.png' }, /from/, withMedia)
  })
})

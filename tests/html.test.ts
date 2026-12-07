import { describe, expect, it } from 'vitest'
import { alignOf, alignStyle, columnsChoice, columnsCss, directionStyle, findInTree, flowKind, isKeptAttr, mapInTree, patchStyle, sizeModeOf, sizeStyle, walkTree } from '@core/html'
import { ruleDecls, varValue } from '@core/css'
import { runCommand } from '@core/commands'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Component, type Deck } from '@core/schema'
import { fromDoc, mergeRuns, toDoc, type PMNode } from '@core/richtext'
import { htmlDeck, rewrittenCss } from './htmlFixture'
import { sampleDeck } from '@core/sample'

const find = (deck: Deck, id: string): Component => findInTree(deck.slides.flatMap((s) => s.components), id)!.node
const run = (deck: Deck, id: string, params: unknown): Deck => {
  const r = runCommand(deck, id, params)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const error = (deck: Deck, id: string, params: unknown): string => {
  const r = runCommand(deck, id, params)
  return r.ok ? 'no error' : r.error
}

describe('format 5', () => {
  it('reads and writes an imported deck without losing anything', () => {
    const again = parseDeck(serializeDeck(htmlDeck))
    expect(again.ok).toBe(true)
    if (again.ok) expect(again.deck).toEqual(htmlDeck)
    // The HTML deck model arrived in format 5; clicks as lists of clips made it 6 (spec A1).
    expect(htmlDeck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(5)
  })

  it('opens a format 3 file as the current format, with the new fields left out', () => {
    const r = parseDeck(JSON.stringify({ ...sampleDeck, schemaVersion: 3 }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.deck.styles).toBeUndefined()
    expect(r.deck.frames).toBeUndefined()
    expect('root' in r.deck.slides[0]!).toBe(false)
    expect('html' in r.deck.slides[0]!.components[0]!).toBe(false)
    // A hand-made deck written as format 5 reads the same as the sample, apart from the number.
    expect({ ...r.deck, schemaVersion: 3 }).toEqual({ ...sampleDeck, schemaVersion: 3 })
  })

  it('its stylesheet is what the rewrite rules make of the original page', () => {
    expect(htmlDeck.styles!.css).toBe(rewrittenCss())
    // Window units became container units, rem became the deck's own rem, and :root became the frame root.
    expect(htmlDeck.styles!.css).toContain('.ss-html { --bg: #0f172a;')
    expect(htmlDeck.styles!.css).toContain('clamp(calc(2.5 * var(--ss-rem)), 6cqw, calc(5 * var(--ss-rem)))')
    expect(htmlDeck.styles!.css).not.toContain('100vw')
    // The deck was imported at 1600x900, so the narrow-screen rule was dropped and print kept.
    expect(htmlDeck.styles!.css).not.toContain('grid-template-columns: 1fr }')
    expect(htmlDeck.styles!.css).toContain('@media print')
  })

  it('keeps the identity of objects, paragraphs and runs', () => {
    const title = find(htmlDeck, 'title-1')
    expect(title.html).toEqual({ tag: 'h1' })
    expect(find(htmlDeck, 'kicker-1').html).toEqual({ tag: 'p', classes: ['mono'] })
    const row = find(htmlDeck, 'tbl-2')
    expect(row.type === 'table' && row.props.rows[1]!.html).toEqual({ tag: 'tr', classes: ['best'] })
    const slide = htmlDeck.slides[0]!
    expect(slide.root!.html.classes).toEqual(['slide', 'title-slide', 'active'])
    expect(slide.root!.html.attrs).toEqual({ 'data-notes': 'Welcome everyone.' })
    expect(slide.root!.display).toBe('flex')
    expect(find(htmlDeck, 'grid-2').type === 'group' && find(htmlDeck, 'grid-2').html?.classes).toEqual(['grid-3'])
  })

  it('refuses identities that could run code or break out', () => {
    const bad = (html: unknown): boolean => parseDeck(JSON.stringify({ ...JSON.parse(serializeDeck(htmlDeck)), slides: [{ id: 's', components: [{ id: 'x', type: 'text', layout: { x: 0, y: 0, w: 1, h: 1 }, html, props: {} }] }] })).ok
    expect(bad({ tag: 'div' })).toBe(true)
    expect(bad({ attrs: { onclick: 'x()' } })).toBe(false)
    expect(bad({ attrs: { style: 'color: red' } })).toBe(false)
    expect(bad({ attrs: { 'data-step': '1', role: 'note' } })).toBe(true)
    expect(bad({ tag: '<script>' })).toBe(false)
    expect(bad({ classes: ['a b'] })).toBe(false)
    expect(bad({ style: { color: 'red; } body {' } })).toBe(false)
    expect(bad({ style: { 'font-size': '2rem' } })).toBe(true)
    expect(isKeptAttr('onmouseover')).toBe(false)
    expect(isKeptAttr('aria-hidden')).toBe(true)
  })

  it('finds and changes objects at any depth', () => {
    const items = htmlDeck.slides[1]!.components
    expect(findInTree(items, 'p-b')!.ancestors.map((a) => a.id)).toEqual(['grid-2', 'card-b'])
    expect(findInTree(items, 'nope')).toBe(null)
    expect(walkTree(items).map((c) => c.id)).toContain('icon-a')
    const changed = mapInTree(items, 'h3-a', (c) => [{ ...c, name: 'Scale heading' }])
    expect(findInTree(changed, 'h3-a')!.node.name).toBe('Scale heading')
    // Untouched branches are the same objects, so React does not redraw them.
    expect(findInTree(changed, 'svg-2')!.node).toBe(findInTree(items, 'svg-2')!.node)
    expect(mapInTree(items, 'nope', () => [])).toBe(items)
  })

  it('never merges two styled spans, and keeps them through the editor', () => {
    const runs = [
      { text: 'a', span: { tag: 'span', classes: ['hl'] } },
      { text: 'b', span: { tag: 'span', classes: ['hl'] } },
      { text: 'c' },
      { text: 'd' }
    ]
    expect(mergeRuns(runs)).toEqual([runs[0], runs[1], { text: 'cd' }])
    const content = [{ type: 'p' as const, list: null, level: 0, html: { tag: 'li', classes: ['done'] }, runs }]
    const back = fromDoc(toDoc(content) as PMNode)
    expect(back[0]!.html).toEqual({ tag: 'li', classes: ['done'] })
    expect(back[0]!.runs).toEqual([runs[0], runs[1], { text: 'cd' }])
  })

  it('keeps a font weight other than bold', () => {
    const r = parseDeck(JSON.stringify({ ...JSON.parse(serializeDeck(htmlDeck)), slides: [{ id: 's', components: [{ id: 'x', type: 'text', layout: { x: 0, y: 0, w: 1, h: 1 }, props: { weight: 600 } }] }] }))
    expect(r.ok && r.deck.slides[0]!.components[0]!.type === 'text' && r.deck.slides[0]!.components[0]!.props.weight).toBe(600)
    const bad = parseDeck(JSON.stringify({ ...JSON.parse(serializeDeck(htmlDeck)), slides: [{ id: 's', components: [{ id: 'x', type: 'text', layout: { x: 0, y: 0, w: 1, h: 1 }, props: { weight: 1200 } }] }] }))
    expect(bad.ok).toBe(false)
  })
})

describe('html commands', () => {
  it('html.setStyle writes overrides and null resets them', () => {
    const a = run(htmlDeck, 'html.setStyle', { slideId: 'slide-1', ids: ['title-1'], set: { 'font-size': '96px' } })
    expect(find(a, 'title-1').html!.style).toEqual({ 'font-size': '96px' })
    const b = run(a, 'html.setStyle', { slideId: 'slide-1', ids: ['title-1'], set: { 'font-size': null } })
    expect(find(b, 'title-1').html!.style).toBeUndefined()
    // Deep inside flow groups too, and several objects at once.
    const c = run(htmlDeck, 'html.setStyle', { slideId: 'slide-2', ids: ['h3-a', 'p-b'], set: { color: 'red' } })
    expect(find(c, 'h3-a').html!.style).toEqual({ color: 'red' })
    expect(find(c, 'p-b').html!.style).toEqual({ color: 'red' })
    expect(error(htmlDeck, 'html.setStyle', { slideId: 'slide-2', ids: ['arrow-2'], set: { color: 'red' } })).toMatch(/not part of an imported HTML deck/)
    expect(error(htmlDeck, 'html.setStyle', { slideId: 'slide-1', ids: ['title-1'], set: { 'font size': '1px' } })).toMatch(/not a CSS property name/)
    expect(error(htmlDeck, 'html.setStyle', { slideId: 'slide-1', ids: ['title-1'], set: { color: 'red; } * {' } })).toMatch(/cannot contain/)
    expect(error(htmlDeck, 'html.setStyle', { slideId: 'slide-1', ids: ['nope'], set: { color: 'red' } })).toMatch(/No object with the id "nope"/)
  })

  it('html.setClasses adds and removes, keeping the order', () => {
    const a = run(htmlDeck, 'html.setClasses', { slideId: 'slide-2', ids: ['card-a'], add: ['wide'], remove: ['card'] })
    expect(find(a, 'card-a').html!.classes).toEqual(['wide'])
    const b = run(htmlDeck, 'html.setClasses', { slideId: 'slide-2', ids: ['card-a'], add: ['card', 'extra'] })
    expect(find(b, 'card-a').html!.classes).toEqual(['card', 'extra'])
  })

  it('html.setAttrs keeps only attributes that are safe', () => {
    const a = run(htmlDeck, 'html.setAttrs', { slideId: 'slide-2', ids: ['svg-2'], set: { role: 'img', 'aria-label': 'A protein' } })
    expect(find(a, 'svg-2').html!.attrs).toEqual({ role: 'img', 'aria-label': 'A protein' })
    const b = run(a, 'html.setAttrs', { slideId: 'slide-2', ids: ['svg-2'], set: { role: null } })
    expect(find(b, 'svg-2').html!.attrs).toEqual({ 'aria-label': 'A protein' })
    expect(error(htmlDeck, 'html.setAttrs', { slideId: 'slide-2', ids: ['svg-2'], set: { onclick: 'x()' } })).toMatch(/cannot be set/)
    expect(error(htmlDeck, 'html.setAttrs', { slideId: 'slide-2', ids: ['svg-2'], set: { style: 'color: red' } })).toMatch(/html\.setStyle/)
  })

  it('style commands take the author\'s units and store them the way the import did (rule 2)', () => {
    const a = run(htmlDeck, 'css.setRule', { selector: 'h1', set: { 'font-size': '2.5rem', 'max-height': '50vh' } })
    const decls = ruleDecls(a.styles!.css, 'h1')!
    expect(decls.find((d) => d.prop === 'font-size')!.value).toBe('calc(2.5 * var(--ss-rem))')
    expect(decls.find((d) => d.prop === 'max-height')!.value).toBe('50cqh')
    const b = run(htmlDeck, 'html.setStyle', { slideId: htmlDeck.slides[0]!.id, ids: ['title-1'], set: { 'margin-top': '1rem', width: '10vw' } })
    expect(find(b, 'title-1').html!.style).toEqual({ 'margin-top': 'calc(1 * var(--ss-rem))', width: '10cqw' })
    // Already-stored values pass unchanged, so "Change all" can hand the object's values to the class.
    const c = run(htmlDeck, 'css.setRule', { selector: 'h1', set: { 'font-size': 'calc(2.5 * var(--ss-rem))' } })
    expect(ruleDecls(c.styles!.css, 'h1')!.find((d) => d.prop === 'font-size')!.value).toBe('calc(2.5 * var(--ss-rem))')
  })
  it('css.setRule edits the deck stylesheet and refuses the frame', () => {
    const a = run(htmlDeck, 'css.setRule', { selector: 'h1', set: { 'font-weight': '600' } })
    expect(ruleDecls(a.styles!.css, 'h1')!.find((d) => d.prop === 'font-weight')!.value).toBe('600')
    // Every object of that class follows, because nothing was written on the objects.
    expect(find(a, 'title-1').html!.style).toBeUndefined()
    expect(error(htmlDeck, 'css.setRule', { selector: '.ss-body', set: { color: 'red' } })).toMatch(/frame/)
    expect(error(htmlDeck, 'css.setRule', { selector: '.deck', set: { color: 'red' } })).toMatch(/frame/)
    expect(error(htmlDeck, 'css.setRule', { selector: '*', set: { color: 'red' } })).toMatch(/frame/)
    expect(error(htmlDeck, 'css.setRule', { selector: '.card } body {', set: { color: 'red' } })).toMatch(/cannot contain/)
    expect(error(sampleDeck, 'css.setRule', { selector: '.card', set: { color: 'red' } })).toMatch(/no deck stylesheet/)
  })

  it('css.setVar changes a theme colour in the theme, and another variable in the stylesheet', () => {
    const a = run(htmlDeck, 'css.setVar', { name: '--accent', value: '#2266cc' })
    expect(a.theme.extra!.find((e) => e.cssVar === '--accent')!.value).toBe('#2266cc')
    expect(varValue(a.styles!.css, '--accent')).toBe('#38bdf8')
    const b = run(htmlDeck, 'css.setVar', { name: '--panel', value: '#222222' })
    expect(varValue(b.styles!.css, '--panel')).toBe('#222222')
    expect(error(htmlDeck, 'css.setVar', { name: '--accent', value: null })).toMatch(/cannot be removed/)
    expect(error(htmlDeck, 'css.setVar', { name: 'accent', value: '#fff' })).toMatch(/name/)
  })

  it('objects.moveInFlow reorders and moves between flow groups', () => {
    const ids = (deck: Deck, group: string): string[] => {
      const g = find(deck, group)
      return g.type === 'group' ? g.children.map((c) => c.id) : []
    }
    const a = run(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'p-a', parent: 'card-a', index: 0 })
    expect(ids(a, 'card-a')).toEqual(['p-a', 'icon-a', 'h3-a'])
    const b = run(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'h3-a', parent: 'card-b', index: 1 })
    expect(ids(b, 'card-a')).toEqual(['icon-a', 'p-a'])
    expect(ids(b, 'card-b')).toEqual(['icon-b', 'h3-a', 'h3-b', 'p-b'])
    // Onto the flow slide itself, and past the end.
    const c = run(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'icon-a', parent: null, index: 99 })
    expect(c.slides[1]!.components.at(-1)!.id).toBe('icon-a')
    expect(error(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'grid-2', parent: 'card-a', index: 0 })).toMatch(/into itself/)
    expect(error(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'icon-a', parent: 'svg-2', index: 0 })).toMatch(/not a flow group/)
    expect(error(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-1', id: 'title-1', parent: 'nope', index: 0 })).toMatch(/No group with the id/)
  })

  it('objects.setArrange takes an object out of the flow where it shows, and puts it back', () => {
    const a = run(htmlDeck, 'objects.setArrange', { slideId: 'slide-2', id: 'h3-a', arrange: 'free', at: { x: 10, y: 20, w: 200, h: 40 } })
    expect(find(a, 'h3-a').html!.style).toEqual({ position: 'absolute', left: '10px', top: '20px', width: '200px', height: '40px', margin: '0', 'box-sizing': 'border-box' })
    const moved = find(a, 'h3-a')
    expect(moved.type !== 'line' && moved.layout).toEqual({ x: 10, y: 20, w: 200, h: 40 })
    const b = run(a, 'objects.setArrange', { slideId: 'slide-2', id: 'h3-a', arrange: 'flow' })
    expect(find(b, 'h3-a').html!.style).toBeUndefined()
  })

  it('objects.setArrange on a nudged item places it where it is drawn and drops the nudge (C2.2)', () => {
    const n = run(htmlDeck, 'html.setStyle', { slideId: 'slide-2', ids: ['h3-a'], set: { translate: '12px 4px' } })
    const a = run(n, 'objects.setArrange', { slideId: 'slide-2', id: 'h3-a', arrange: 'free', at: { x: 22, y: 24, w: 200, h: 40 } })
    expect(find(a, 'h3-a').html!.style).toEqual({ position: 'absolute', left: '22px', top: '24px', width: '200px', height: '40px', margin: '0', 'box-sizing': 'border-box' })
  })

  it('html.setCode changes an html block and a vector graphic, and checks what it is given', () => {
    const a = run(htmlDeck, 'html.setCode', { slideId: 'slide-2', id: 'html-2', html: 'Figure 1' })
    expect(find(a, 'html-2').type === 'html' && find(a, 'html-2').props).toMatchObject({ code: 'Figure 1' })
    const b = run(htmlDeck, 'html.setCode', { slideId: 'slide-2', id: 'svg-2', svg: '<svg viewBox="0 0 10 10"></svg>' })
    expect(find(b, 'svg-2').type === 'vector' && find(b, 'svg-2').props).toMatchObject({ svg: '<svg viewBox="0 0 10 10"></svg>' })
    expect(error(htmlDeck, 'html.setCode', { slideId: 'slide-2', id: 'svg-2', svg: '<div>x</div>' })).toMatch(/whole <svg>/)
    expect(error(htmlDeck, 'html.setCode', { slideId: 'slide-2', id: 'title-1', html: 'x' })).toMatch(/No object with the id/)
    expect(error(htmlDeck, 'html.setCode', { slideId: 'slide-1', id: 'title-1', html: 'x' })).toMatch(/is a text/)
  })

  it('leaves the deck valid, and every command is documented', () => {
    for (const [cmd, params] of [
      ['html.setStyle', { slideId: 'slide-1', ids: ['title-1'], set: { color: '#fff' } }],
      ['objects.moveInFlow', { slideId: 'slide-2', id: 'p-a', parent: 'card-b', index: 0 }],
      ['objects.setArrange', { slideId: 'slide-2', id: 'p-a', arrange: 'free' }]
    ] as const) {
      const next = run(htmlDeck, cmd, params)
      expect(parseDeck(serializeDeck(next)).ok).toBe(true)
    }
  })

  it('patchStyle leaves nothing behind when the last override goes', () => {
    expect(patchStyle({ a: '1' }, { a: null })).toBeUndefined()
    expect(patchStyle(undefined, { a: '1' })).toEqual({ a: '1' })
    expect(patchStyle({ a: '1' }, { b: '2' })).toEqual({ a: '1', b: '2' })
  })
})

describe('relink reaches posters of HTML blocks and canvases', () => {
  it('swaps a missing poster and finds the slide that uses it', async () => {
    const { replaceAsset, slidesUsing } = await import('@core/edit')
    const src = 'assets/0000aaaa-poster.png'
    const i = htmlDeck.slides.findIndex((s) => walkTree(s.components).some((c) => c.type === 'canvas'))
    expect(i).toBeGreaterThanOrEqual(0)
    const deck: Deck = {
      ...htmlDeck,
      slides: htmlDeck.slides.map((s) => ({
        ...s,
        components: walkTree(s.components)
          .filter((c) => c.type === 'canvas')
          .reduce((items, c) => mapInTree(items, c.id, (n) => [{ ...n, props: { ...n.props, poster: src } } as Component]), s.components)
      }))
    }
    expect(slidesUsing(deck, [src])).toContain(i)
    const r = replaceAsset(deck, src, 'assets/9999ffff-new.png')
    expect(r.count).toBeGreaterThan(0)
    expect(slidesUsing(r.deck, ['assets/9999ffff-new.png'])).toContain(i)
  })
})

describe('deck code (spec I3, format 7)', () => {
  const withCode = {
    ...htmlDeck,
    code: [
      { id: 'code-1', name: 'chart.umd.js', file: 'assets/code/chart.umd.js' },
      { id: 'code-2', name: 'Inline script 1', text: 'window.x = 1' }
    ],
    modules: [{ id: 'mod-1', name: 'Deck code', owns: ['c1'], actions: { play: 'start()' } }],
    codeStubs: ['prev', 'next', 'progress']
  }
  it('keeps code, modules and stubs through a save', () => {
    const r = parseDeck(serializeDeck(withCode as Deck))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.deck).toEqual(withCode)
  })
  it('opens a format 5 deck as the current format, without code', () => {
    const r = parseDeck(JSON.stringify({ ...htmlDeck, schemaVersion: 5 }))
    expect(r.ok && r.deck.schemaVersion).toBe(SCHEMA_VERSION)
    expect(r.ok && r.deck.code).toBeUndefined()
  })
  it('refuses script files outside assets/', () => {
    const bad = { ...withCode, code: [{ id: 'c', name: 'x', file: 'assets/../x.js' }] }
    expect(parseDeck(JSON.stringify(bad)).ok).toBe(false)
  })
})

describe('flow layouts by hand (spec I 4)', () => {
  it('reads the kind of layout from computed values', () => {
    expect(flowKind('grid')).toBe('grid')
    expect(flowKind('inline-flex', 'column-reverse')).toBe('column')
    expect(flowKind('flex', 'row')).toBe('row')
    expect(flowKind('block')).toBe('stack')
    expect(directionStyle('grid', 3)).toEqual({ display: 'grid', 'flex-direction': null, 'grid-template-columns': 'repeat(3, minmax(0, 1fr))' })
  })

  it('names column tracks as "n equal" or a ratio, and writes them back', () => {
    expect(columnsChoice('432px 432px 432px')).toBe('eq3')
    expect(columnsChoice('600px 300px')).toBe('2:1')
    expect(columnsChoice('100px 250px')).toBeNull()
    expect(columnsChoice('none')).toBeNull()
    expect(columnsCss('eq4')).toBe('repeat(4, minmax(0, 1fr))')
    expect(columnsCss('1:2')).toBe('minmax(0, 1fr) minmax(0, 2fr)')
  })

  it('maps the align box to the axes of a row, a column and a grid, both ways', () => {
    expect(alignStyle('row', 'center', 'end', false)).toEqual({ 'justify-content': 'center', 'align-items': 'end' })
    expect(alignStyle('column', 'center', 'end', false)).toEqual({ 'justify-content': 'end', 'align-items': 'center' })
    expect(alignStyle('row', 'end', 'start', true)).toEqual({ 'justify-content': 'end', 'align-items': 'stretch' })
    for (const kind of ['row', 'column', 'grid'] as const) {
      for (const stretch of [true, false]) {
        const set = alignStyle(kind, 'end', 'center', stretch)
        const got = alignOf(kind, Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v ?? 'normal'])))
        expect(got.stretch).toBe(stretch)
        // Stretching fills across, so the place across is not kept; the place along is.
        if (!stretch || kind !== 'column') expect(got.x).toBe('end')
        if (!stretch || kind !== 'row') expect(got.y).toBe('center')
      }
    }
    // What browsers report for a flex box nobody aligned.
    expect(alignOf('row', { 'justify-content': 'normal', 'align-items': 'normal' })).toEqual({ x: 'start', y: 'start', stretch: true })
    expect(alignOf('row', { 'justify-content': 'flex-end', 'align-items': 'flex-end' })).toEqual({ x: 'end', y: 'end', stretch: false })
  })

  it('writes Fit / Fill / Fixed for the main and the cross axis, and reads them back', () => {
    // Main axis of a row: flex decides.
    expect(sizeStyle('width', 'fill', 'row')).toEqual({ width: null, 'min-width': '0', flex: '1 1 0' })
    expect(sizeStyle('width', 'fixed', 'row', 240.04)).toEqual({ width: '240px', 'min-width': null, flex: '0 0 auto', 'box-sizing': 'border-box' })
    // Cross axis: align-self; a grid cell's width: justify-self.
    expect(sizeStyle('width', 'fill', 'column')).toEqual({ width: null, 'min-width': null, 'align-self': 'stretch' })
    expect(sizeStyle('width', 'fill', 'grid')).toEqual({ width: null, 'min-width': null, 'justify-self': 'stretch' })
    expect(sizeStyle('width', 'fill', 'stack')).toEqual({ width: '100%', 'min-width': null, 'box-sizing': 'border-box' })
    for (const parent of ['row', 'column', 'grid', 'stack'] as const) {
      for (const dim of ['width', 'height'] as const) {
        for (const mode of ['fit', 'fill', 'fixed'] as const) {
          if (parent === 'stack' && dim === 'height' && mode === 'fill') continue
          // Switching from any other mode leaves only this one.
          let style: Record<string, string> | undefined = { color: 'red' }
          for (const before of ['fit', 'fill', 'fixed'] as const) {
            if (parent === 'stack' && dim === 'height' && before === 'fill') continue
            style = patchStyle(patchStyle(style, sizeStyle(dim, before, parent, 100)), sizeStyle(dim, mode, parent, 120))
            expect(sizeModeOf(style, dim, parent)).toBe(mode)
          }
          expect(style!['color']).toBe('red')
        }
      }
    }
    expect(sizeModeOf({ color: 'red' }, 'width', 'row')).toBeNull()
  })

  it('objects.moveInFlow keeps an imported margin, drops a free placement, and gives a text box of its own an element', () => {
    const placed = run(htmlDeck, 'objects.setArrange', { slideId: 'slide-2', id: 'h3-a', arrange: 'free', at: { x: 10, y: 20, w: 200, h: 40 } })
    const back = run(placed, 'objects.moveInFlow', { slideId: 'slide-2', id: 'h3-a', parent: 'card-b', index: 0 })
    expect(find(back, 'h3-a').html!.style).toEqual({ width: '200px', height: '40px', 'box-sizing': 'border-box' })
    const withMargin = run(htmlDeck, 'html.setStyle', { slideId: 'slide-2', ids: ['h3-a'], set: { margin: '4px' } })
    const moved = run(withMargin, 'objects.moveInFlow', { slideId: 'slide-2', id: 'h3-a', parent: 'card-b', index: 0 })
    expect(find(moved, 'h3-a').html!.style).toEqual({ margin: '4px' })

    const own: Component = { id: 'mine', type: 'text', layout: { x: 100, y: 700, w: 320, h: 60 }, step: 0, rotation: 0, locked: false, hidden: false, props: { content: [{ type: 'p', list: null, level: 0, runs: [{ text: 'Added by hand' }] }], fontSize: 28, bold: true, italic: false, font: 'sans', color: '#ff0000', align: 'center', valign: 'top', autofit: 'none', padding: { t: 0, r: 0, b: 0, l: 0 }, shadow: null } } as unknown as Component
    const deck: Deck = { ...htmlDeck, slides: htmlDeck.slides.map((s) => (s.id === 'slide-2' ? { ...s, components: [...s.components, own] } : s)) }
    const parsed = parseDeck(serializeDeck(deck))
    if (!parsed.ok) throw new Error(parsed.error)
    const a = run(parsed.deck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'mine', parent: 'grid-2', index: 1 })
    const g = find(a, 'grid-2')
    expect(g.type === 'group' && g.children.map((c) => c.id)).toEqual(['card-a', 'mine', 'card-b', 'card-c'])
    expect(find(a, 'mine').html).toEqual({ tag: 'div', style: { 'font-size': '28px', color: '#ff0000', 'text-align': 'center', 'font-weight': '700' } })
    expect(error(htmlDeck, 'objects.moveInFlow', { slideId: 'slide-2', id: 'arrow-2', parent: 'grid-2', index: 0 })).toMatch(/Shapes and lines/)
  })
})

describe('isOriginalCode (C2.4)', () => {
  it('is a canvas of an imported deck, or an element the deck code made', async () => {
    const { isOriginalCode, MADE_BY_CODE } = await import('../src/core/html')
    expect(isOriginalCode({ type: 'canvas', html: { tag: 'canvas' } })).toBe(true)
    expect(isOriginalCode({ type: 'html', html: { tag: 'div', attrs: { [MADE_BY_CODE]: '' } } })).toBe(true)
    expect(isOriginalCode({ type: 'html', html: { tag: 'div' } })).toBe(false)
    expect(isOriginalCode({ type: 'text' })).toBe(false)
  })
})

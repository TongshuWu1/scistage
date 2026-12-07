import { describe, expect, it } from 'vitest'
import { buildPlayerDocument } from '@core/playerDoc'
import { changeLines, embeddedFiles, markupHash, mergeRoundTrip, readExportedPage, type ExportedPage } from '@core/roundTrip'
import type { Component, Deck, Slide } from '@core/schema'
import { htmlDeck } from './htmlFixture'

// Spec I 9: re-import of a page SciStage exported.

const textOf = (c: Component | undefined): string => (c?.type === 'text' ? c.props.content.map((p) => p.runs.map((r) => ('text' in r ? r.text : '')).join('')).join(' ') : '')
const withText = (c: Component, text: string): Component => (c.type === 'text' ? { ...c, props: { ...c.props, content: [{ ...c.props.content[0]!, runs: [{ text }] }] } } : c)

describe('reading an exported page', () => {
  it('finds the deck and the hashes in a page SciStage wrote', () => {
    const page = buildPlayerDocument({ deck: htmlDeck, slides: [{ id: 'slide-1', markup: '<section data-ss-root=""><h2 data-ss-id="a">Hi</h2></section>', hashes: { a: '0123456789abcdef' } }], player: '', runtime: '' })
    const r = readExportedPage(page)
    expect(r).not.toBeNull()
    expect(JSON.parse(r!.deckJson).slides).toHaveLength(htmlDeck.slides.length)
    expect(r!.hashes).toEqual({ a: '0123456789abcdef' })
  })
  it('says no to any other page', () => {
    expect(readExportedPage('<!doctype html><html><body><script type="application/json" id="ss-deck">{}</script></body></html>')).toBeNull()
  })
})

describe('merging an edited page with the deck it was exported from', () => {
  const s1 = htmlDeck.slides[0]!
  const old: Deck = {
    ...htmlDeck,
    slides: [
      {
        ...s1,
        components: s1.components.map((c) => (c.id === 'title-1' ? { ...c, name: 'Title', locked: true } : c)),
        beats: [{ id: 'b1', items: [{ id: 'i1', target: 'sub-1', clip: 'fade-in' }, { id: 'i2', target: 'kicker-1', clip: 'fade-in' }] }],
        triggers: [{ id: 't1', on: { click: 'sub-1' }, mode: 'toggle', items: [{ id: 'i3', target: 'kicker-1', clip: 'pulse', at: 0 }] }]
      } as Slide,
      ...htmlDeck.slides.slice(1)
    ]
  }
  // What the generic importer makes of the edited page: the heading's words changed, sub-1 deleted, a paragraph
  // added; the importer does not know names, locks, clicks or triggers. kicker-1 comes back slightly different
  // (a measured size), but its markup is untouched, so the old object must win.
  const kicker = s1.components.find((c) => c.id === 'kicker-1')!
  const added = withText({ ...kicker, id: 'new-1', name: undefined } as Component, 'A new paragraph')
  const fresh: Deck = {
    ...htmlDeck,
    slides: [
      {
        ...s1,
        root: s1.root ? { ...s1.root, html: { ...s1.root.html, style: { ...(s1.root.html.style ?? {}), '--ss-w': '1600px' } } } : s1.root,
        components: [{ ...kicker, rotation: 1 } as Component, withText(s1.components.find((c) => c.id === 'title-1')!, 'Changed by hand'), added],
        beats: []
      } as Slide,
      ...htmlDeck.slides.slice(1)
    ]
  }
  const src = { kicker: '<p data-ss-id="kicker-1">Kicker</p>', title: '<h1 data-ss-id="title-1">Changed by hand</h1>' }
  const page: ExportedPage = { deckJson: '', hashes: { 'kicker-1': markupHash(src.kicker), 'title-1': markupHash('<h1 data-ss-id="title-1">Old</h1>'), 'sub-1': 'x' }, deckCss: null, themeCss: null }
  const { deck, changes } = mergeRoundTrip(old, fresh, page, { elements: { 'kicker-1': src.kicker, 'title-1': src.title } })
  const slide = deck.slides[0]!

  it('keeps an untouched element as the exact old object', () => {
    expect(slide.components.find((c) => c.id === 'kicker-1')).toEqual(kicker)
  })
  it('takes the new content of an edited element, but keeps its id, name and lock', () => {
    const t = slide.components.find((c) => c.id === 'title-1')!
    expect(textOf(t)).toBe('Changed by hand')
    expect(t.name).toBe('Title')
    expect(t.locked).toBe(true)
  })
  it('drops removed objects with their clicks and triggers, and keeps the rest', () => {
    expect(slide.components.some((c) => c.id === 'sub-1')).toBe(false)
    expect(slide.beats).toEqual([{ id: 'b1', items: [{ id: 'i2', target: 'kicker-1', clip: 'fade-in' }] }])
    expect(slide.triggers ?? []).toEqual([])
  })
  it('adds new elements as new objects', () => {
    expect(textOf(slide.components.find((c) => c.id === 'new-1'))).toBe('A new paragraph')
  })
  it('leaves out the variables the player wrote on the slide root', () => {
    expect(slide.root).toEqual(s1.root)
  })
  it('says what happened, in plain words', () => {
    expect(changes.kept).toBeGreaterThan(0)
    const lines = changeLines(changes)
    expect(lines).toContain('Slide 1: 2 animations went with their objects.')
    expect(lines).toContain('Edited: Slide 1: Title.')
    expect(lines).toContain('New: Slide 1: the text “A new paragraph”.')
    expect(lines.some((l) => l.startsWith('Removed: Slide 1:'))).toBe(true)
  })
})

describe('files carried inside a one-file page', () => {
  it('reads pictures and code, and refuses paths outside assets', () => {
    const page = [
      '<script type="application/octet-stream" data-asset="assets/a.png" data-mime="image/png">aGVsbG8=</script>',
      '<script type="application/octet-stream" data-asset="assets/../x.png" data-mime="image/png">aGVsbG8=</script>',
      '<script type="application/octet-stream" data-asset="assets/.." data-mime="image/png">aGVsbG8=</script>',
      '<script data-ss-file="assets/code/deck.js">if (a <\\/script) {}</script>'
    ].join('\n')
    const files = embeddedFiles(page)
    expect(files.map((f) => f.path)).toEqual(['assets/a.png', 'assets/code/deck.js'])
    expect(files[0]!.data.toString()).toBe('hello')
    expect(files[1]!.data.toString()).toBe('if (a </script) {}')
  })
})

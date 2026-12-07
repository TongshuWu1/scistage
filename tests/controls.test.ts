import { describe, expect, it } from 'vitest'
import { DEFAULT_CONTROLS, effectiveProgress, mergeControls, progressOf, sectionAt, sectionLabel, sectionsOf } from '@core/controls'
import { addSlide, duplicateSlide, removeSlide } from '@core/edit'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Deck } from '@core/schema'

/** A deck whose slides carry these section markers (undefined = no marker). */
function deckWith(markers: (string | undefined)[]): Deck {
  const r = parseDeck(JSON.stringify({ schemaVersion: 3, slides: markers.map((section, i) => ({ id: `s${i + 1}`, components: [], ...(section !== undefined ? { section } : {}) })) }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}

describe('format 3', () => {
  it('turns slideNumbers of format 2 into the footer, and gives controls their defaults', () => {
    for (const slideNumbers of [true, false]) {
      const r = parseDeck(JSON.stringify({ schemaVersion: 2, slideNumbers, slides: [{ id: 's1', components: [] }] }))
      if (!r.ok) throw new Error(r.error)
      expect(r.deck.schemaVersion).toBe(SCHEMA_VERSION)
      expect(r.deck.footer).toEqual({ text: '', number: slideNumbers, color: 'theme:muted' })
      expect(r.deck.controls).toEqual(DEFAULT_CONTROLS)
      expect(r.deck.slides[0]!.showFooter).toBe(true)
      expect('section' in r.deck.slides[0]!).toBe(false)
      const written = JSON.parse(serializeDeck(r.deck))
      expect('slideNumbers' in written).toBe(false)
      expect(written.schemaVersion).toBe(SCHEMA_VERSION)
    }
  })
  it('opens format 1 the same way, with slide numbers on', () => {
    const r = parseDeck(JSON.stringify({ schemaVersion: 1, slides: [{ id: 's1', components: [] }] }))
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.footer.number).toBe(true)
    expect(r.deck.controls.style).toBe('minimal')
  })
  it('keeps what a format 3 file says', () => {
    const r = parseDeck(JSON.stringify({ schemaVersion: 3, footer: { text: 'Course', number: false }, controls: { style: 'bar', buttons: { notes: false } }, slides: [{ id: 's1', section: 'Intro', showFooter: false, components: [] }] }))
    if (!r.ok) throw new Error(r.error)
    expect(r.deck.footer).toEqual({ text: 'Course', number: false, color: 'theme:muted' })
    expect(r.deck.controls.style).toBe('bar')
    expect(r.deck.controls.buttons).toEqual({ notes: false, fullscreen: true })
    expect(r.deck.slides[0]).toMatchObject({ section: 'Intro', showFooter: false })
  })
  it('refuses controls it does not know', () => {
    expect(parseDeck(JSON.stringify({ schemaVersion: 3, controls: { style: 'fancy' }, slides: [{ id: 's1', components: [] }] })).ok).toBe(false)
  })
})

describe('sections', () => {
  it('a marker starts a section that runs until the next marker', () => {
    const d = deckWith([undefined, 'A', undefined, undefined, 'B', undefined])
    expect(sectionsOf(d)).toEqual([
      { name: 'A', start: 1, count: 3 },
      { name: 'B', start: 4, count: 2 }
    ])
    expect(sectionAt(d, 0)).toBeNull()
    expect(sectionAt(d, 3)?.name).toBe('A')
    expect(sectionAt(d, 5)?.name).toBe('B')
  })
  it('has no sections without markers, and an empty name is still a section', () => {
    expect(sectionsOf(deckWith([undefined, undefined]))).toEqual([])
    expect(sectionsOf(deckWith(['', undefined]))).toEqual([{ name: '', start: 0, count: 2 }])
    expect(sectionLabel('')).toBe('Untitled section')
    expect(sectionLabel('Results')).toBe('Results')
  })
  it('progress by slides is (slide + 1) / count', () => {
    const d = deckWith([undefined, undefined, undefined, undefined])
    expect(progressOf(d, 0).fraction).toBe(0.25)
    expect(progressOf(d, 3).fraction).toBe(1)
  })
  it('section segments fill by the share of their slides reached; slides before the first marker join the first segment', () => {
    const d = deckWith([undefined, 'A', undefined, undefined, 'B', undefined])
    // Segment A covers slides 0-3 (four slides), B slides 4-5.
    expect(progressOf(d, 0).segments).toEqual([
      { name: 'A', start: 0, count: 4, fill: 0.25 },
      { name: 'B', start: 4, count: 2, fill: 0 }
    ])
    expect(progressOf(d, 4).segments.map((s) => s.fill)).toEqual([1, 0.5])
    expect(progressOf(d, 5).segments.map((s) => s.fill)).toEqual([1, 1])
  })
  it('one section is shown as slides; Line always shows some progress', () => {
    const one = deckWith(['Only', undefined])
    const two = deckWith(['A', 'B'])
    expect(effectiveProgress({ style: 'bar', progress: 'sections' }, one)).toBe('slides')
    expect(effectiveProgress({ style: 'bar', progress: 'sections' }, two)).toBe('sections')
    expect(effectiveProgress({ style: 'line', progress: 'none' }, two)).toBe('slides')
    expect(effectiveProgress({ style: 'minimal', progress: 'none' }, two)).toBe('none')
  })
  it('deleting the first slide of a section hands the section to the next slide', () => {
    const d = deckWith(['A', undefined, 'B', undefined])
    expect(sectionsOf(removeSlide(d, 2))).toEqual([{ name: 'A', start: 0, count: 2 }, { name: 'B', start: 2, count: 1 }])
    // Unless the next slide starts its own section: then the section goes with the slide.
    const e = deckWith(['A', 'B', undefined])
    expect(sectionsOf(removeSlide(e, 0))).toEqual([{ name: 'B', start: 0, count: 2 }])
  })
  it('a duplicated slide joins its source section instead of starting a second one', () => {
    const d = deckWith(['A', undefined])
    const r = duplicateSlide(d, 0)
    expect(sectionsOf(r.deck)).toEqual([{ name: 'A', start: 0, count: 3 }])
  })
  it('new title slides have no footer; other new slides do', () => {
    const d = deckWith([undefined])
    expect(addSlide(d, 0, 'title').deck.slides[1]!.showFooter).toBe(false)
    expect(addSlide(d, 0, 'content').deck.slides[1]!.showFooter).toBe(true)
  })
})

describe('controls', () => {
  it('merges a part into what is there', () => {
    const c = mergeControls(DEFAULT_CONTROLS, { style: 'line', buttons: { fullscreen: false } })
    expect(c).toEqual({ ...DEFAULT_CONTROLS, style: 'line', buttons: { notes: true, fullscreen: false } })
    expect(mergeControls(c, {})).toEqual(c)
  })
})

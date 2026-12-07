import { describe, expect, it } from 'vitest'
import { parseDeck } from '@core/schema'
import { applyIntent, parseIntent, presentKey, type PresentState } from '@core/present'

const parsed = parseDeck(
  JSON.stringify({
    schemaVersion: 1,
    slides: [
      { id: 'a', notes: 'Say hello', components: [{ id: 't1', type: 'text', layout: { x: 0, y: 0, w: 9, h: 9 }, step: 0, props: { content: [] } }, { id: 't2', type: 'text', layout: { x: 0, y: 0, w: 9, h: 9 }, step: 2, props: { content: [] } }] },
      { id: 'b', components: [] },
      { id: 'c', components: [] }
    ]
  })
)
if (!parsed.ok) throw new Error(parsed.error)
const deck = parsed.deck
const at = (slide: number, step = 0, black: PresentState['black'] = null): PresentState => ({ slide, step, black })

describe('speaker notes', () => {
  it('are kept per slide and default to empty', () => {
    expect(deck.slides.map((s) => s.notes)).toEqual(['Say hello', '', ''])
  })
})

describe('slide show position', () => {
  it('steps through clicks, then slides, and stops at both ends', () => {
    expect(applyIntent(deck, at(0, 0), { type: 'next' })).toEqual(at(0, 1))
    expect(applyIntent(deck, at(0, 2), { type: 'next' })).toEqual(at(1, 0))
    expect(applyIntent(deck, at(2, 0), { type: 'next' })).toEqual(at(2, 0))
    expect(applyIntent(deck, at(1, 0), { type: 'prev' })).toEqual(at(0, 2))
    expect(applyIntent(deck, at(0, 0), { type: 'prev' })).toEqual(at(0, 0))
  })

  it('jumps to the first, the last and a numbered slide, staying inside the deck', () => {
    expect(applyIntent(deck, at(1, 0), { type: 'first' })).toEqual(at(0))
    expect(applyIntent(deck, at(0, 1), { type: 'last' })).toEqual(at(2))
    expect(applyIntent(deck, at(0), { type: 'goto', slide: 1 })).toEqual(at(1))
    expect(applyIntent(deck, at(0), { type: 'goto', slide: 99 })).toEqual(at(2))
    expect(applyIntent(deck, at(2), { type: 'goto', slide: -1 })).toEqual(at(0))
  })

  it('blanks the screen and comes back without moving', () => {
    const black = applyIntent(deck, at(0, 1), { type: 'black', value: 'black' })
    expect(black).toEqual(at(0, 1, 'black'))
    expect(applyIntent(deck, black, { type: 'black', value: 'black' })).toEqual(at(0, 1))
    expect(applyIntent(deck, black, { type: 'black', value: 'white' })).toEqual(at(0, 1, 'white'))
    // The first "next" after a blank screen only shows the slide again.
    expect(applyIntent(deck, black, { type: 'next' })).toEqual(at(0, 1))
    expect(applyIntent(deck, black, { type: 'goto', slide: 2 })).toEqual(at(2))
  })

  it('accepts only well-formed intents from a window', () => {
    expect(parseIntent({ type: 'next' })).toEqual({ type: 'next' })
    expect(parseIntent({ type: 'goto', slide: 3, extra: 1 })).toEqual({ type: 'goto', slide: 3 })
    expect(parseIntent({ type: 'goto', slide: '3' })).toBeNull()
    expect(parseIntent({ type: 'black', value: 'pink' })).toBeNull()
    expect(parseIntent({ type: 'open', path: 'C:/' })).toBeNull()
    expect(parseIntent('next')).toBeNull()
    expect(parseIntent(null)).toBeNull()
  })
})

describe('slide show keys', () => {
  const key = (k: string, digits = '', mods = {}): ReturnType<typeof presentKey> => presentKey({ key: k, ...mods }, digits)

  it('covers the forward and back keys of keyboards and clickers', () => {
    for (const k of ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']) expect(key(k).intent).toEqual({ type: 'next' })
    for (const k of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']) expect(key(k).intent).toEqual({ type: 'prev' })
    expect(key('Home').intent).toEqual({ type: 'first' })
    expect(key('End').intent).toEqual({ type: 'last' })
    expect(key('Escape').intent).toEqual({ type: 'exit' })
  })

  it('no longer uses N and P, which the exported player needs for notes', () => {
    expect(key('n')).toEqual({ intent: null, digits: '', handled: false })
    expect(key('p')).toEqual({ intent: null, digits: '', handled: false })
  })

  it('blanks with B, full stop and W', () => {
    expect(key('b').intent).toEqual({ type: 'black', value: 'black' })
    expect(key('B').intent).toEqual({ type: 'black', value: 'black' })
    expect(key('.').intent).toEqual({ type: 'black', value: 'black' })
    expect(key('w').intent).toEqual({ type: 'black', value: 'white' })
  })

  it('goes to a slide with a number and Enter', () => {
    let r = key('1')
    expect(r).toEqual({ intent: null, digits: '1', handled: true })
    r = key('2', r.digits)
    expect(r.digits).toBe('12')
    expect(key('Enter', r.digits)).toEqual({ intent: { type: 'goto', slide: 11 }, digits: '', handled: true })
    // Backspace corrects the number instead of going back a slide.
    expect(key('Backspace', '12')).toEqual({ intent: null, digits: '1', handled: true })
    // Any other slide show key drops the number.
    expect(key('ArrowRight', '12')).toEqual({ intent: { type: 'next' }, digits: '', handled: true })
  })

  it('toggles the presenter window with Alt+P and leaves other shortcuts alone', () => {
    expect(key('p', '', { altKey: true }).intent).toEqual({ type: 'togglePresenter' })
    expect(key('w', '', { ctrlKey: true }).handled).toBe(false)
    expect(key('F5').handled).toBe(false)
  })
})

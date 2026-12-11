import { describe, expect, it } from 'vitest'
import { CLIPS, clipDef } from '@core/clips'
import { clipNameTaken } from '@core/clipEdit'
import { runCommand } from '@core/commands'
import { keyframesFor, objectAt } from '@core/motion'
import { parseDeck, SCHEMA_VERSION, serializeDeck, type Deck } from '@core/schema'

// A4c PR 6 (design item 8): clip names are compared trimmed and with case ignored, for new names and renames only.
// A file saved before that may hold "glide" and "Glide": it still opens, plays, and both clips can be edited and renamed.

const glide = (id: string, name: string, add: number): unknown => ({
  id, name, kind: 'enter', ms: 600, ease: 'smooth', params: [], custom: true,
  tracks: [{ prop: 'x', keys: [{ t: 0, v: { $to: true, add } }, { t: 1, v: '$to' }] }]
})
function oldDeck(): Deck {
  const r = parseDeck(JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    title: 'Two glides',
    clips: [glide('c-enter-glide', 'glide', -100), glide('c-enter-glide-2', 'Glide', -300)],
    slides: [{
      id: 's',
      components: [
        { id: 'a', type: 'shape', layout: { x: 100, y: 100, w: 100, h: 100 }, props: {} },
        { id: 'b', type: 'shape', layout: { x: 500, y: 100, w: 100, h: 100 }, props: {} }
      ],
      beats: [{ id: 'k1', items: [{ id: 'i1', target: 'a', clip: 'c-enter-glide', at: 0 }, { id: 'i2', target: 'b', clip: 'c-enter-glide-2', at: 0 }] }]
    }]
  }))
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const run = (deck: Deck, id: string, params: unknown): Deck => {
  const r = runCommand(deck, id, params)
  if (!r.ok) throw new Error(r.error)
  return r.deck
}
const error = (deck: Deck, id: string, params: unknown): string => {
  const r = runCommand(deck, id, params)
  if (r.ok) throw new Error(`${id} ran`)
  return r.error
}

describe('clip names that differ only in case (old files)', () => {
  it('a file with "glide" and "Glide" opens and saves as it was', () => {
    const d = oldDeck()
    expect(d.clips.map((c) => c.name)).toEqual(['glide', 'Glide'])
    const again = parseDeck(serializeDeck(d))
    expect(again.ok && again.deck.clips.map((c) => c.name)).toEqual(['glide', 'Glide'])
  })
  it('each animation plays its own clip, found by id, not by name', () => {
    const d = oldDeck()
    const slide = d.slides[0]!
    const [i1, i2] = slide.beats[0]!.items
    const from = (it: typeof i1) => keyframesFor(it!, clipDef(it!.clip, d)!, null, objectAt(slide, it!.target, 1), d)
    const left = (it: typeof i1) => from(it).find((a) => a.css === 'left')!.keyframes.map((k) => k.value)
    // "glide" starts 100 px left of where its object ends (x 100), "Glide" 300 px left (x 500).
    expect(left(i1)).toEqual(['0px', '100px'])
    expect(left(i2)).toEqual(['200px', '500px'])
  })
  it('both can be edited, each on its own', () => {
    let d = run(oldDeck(), 'clips.update', { clipId: 'c-enter-glide', patch: { ms: 900 } })
    d = run(d, 'clips.update', { clipId: 'c-enter-glide-2', patch: { ms: 300 } })
    expect(d.clips.map((c) => [c.name, c.ms])).toEqual([['glide', 900], ['Glide', 300]])
    // A change that sends the name back as it is (as a panel does) is no rename, so it is not refused.
    expect(run(d, 'clips.update', { clipId: 'c-enter-glide', patch: { name: 'glide', ease: 'linear' } }).clips[0]!.name).toBe('glide')
  })
  it('both can be renamed, but not to a name another clip has in any case', () => {
    const d = oldDeck()
    expect(run(d, 'clips.update', { clipId: 'c-enter-glide', patch: { name: 'Slow glide' } }).clips.map((c) => c.name)).toEqual(['Slow glide', 'Glide'])
    expect(run(d, 'clips.update', { clipId: 'c-enter-glide-2', patch: { name: 'Fast glide' } }).clips.map((c) => c.name)).toEqual(['glide', 'Fast glide'])
    expect(error(d, 'clips.update', { clipId: 'c-enter-glide', patch: { name: 'GLIDE' } })).toBe('Another animation is already called "GLIDE".')
  })
})

describe('new clip names are compared trimmed and with case ignored', () => {
  const d = oldDeck()
  it('clipNameTaken', () => {
    expect(clipNameTaken(d, 'GLIDE')).toBe(true)
    expect(clipNameTaken(d, '  glide ')).toBe(true)
    expect(clipNameTaken(d, CLIPS[0]!.name.toUpperCase())).toBe(true)
    expect(clipNameTaken(d, 'Glider')).toBe(false)
  })
  it('a rename to another clip\'s name in another case is refused, by hand and for Claude alike', () => {
    const made = run(d, 'clips.create', { kind: 'emphasis', name: 'Hop' })
    const id = made.clips.at(-1)!.id
    expect(error(made, 'clips.update', { clipId: id, patch: { name: ' gLiDe ' } })).toBe('Another animation is already called "gLiDe".')
  })
  it('a new clip asked for under a taken name gets a free one', () => {
    const made = run(d, 'clips.create', { kind: 'emphasis', name: ' GLIDE ' })
    expect(made.clips.at(-1)!.name).toBe('GLIDE 2')
  })
})

import { describe, expect, it } from 'vitest'
import { saveNews, type SaveShown } from '../src/core/saveNews'

/** Runs a sequence of states and collects what is said. */
const said = (states: SaveShown[]): (string | null)[] => {
  let bad = false
  return states.map((s) => {
    const r = saveNews(s, bad)
    bad = r.bad
    return r.say
  })
}

describe('what the screen reader hears about saving', () => {
  it('routine autosaves are silent', () => {
    expect(said(['saved', 'saving', 'saved', 'saving', 'saved'])).toEqual([null, null, null, null, null])
  })
  it('a failed save is said, and so is the first save that works after it, then silence again', () => {
    expect(said(['saving', 'failed', 'saving', 'saved', 'saving', 'saved'])).toEqual([null, 'Not saved', null, 'Saved', null, null])
  })
  it('a change made outside SciStage counts as not saved', () => {
    expect(said(['outside', 'saved'])).toEqual(['Not saved', 'Saved'])
  })
  it('read-only is said when it opens', () => {
    expect(said(['readOnly'])).toEqual(['Read-only'])
  })
})

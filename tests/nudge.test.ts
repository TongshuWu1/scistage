import { describe, expect, it } from 'vitest'
import { nudgeOf, nudgeStyle, unnudge, NUDGE_REFUSED } from '../src/core/html'
import { forAgent } from '../src/core/htmlOut'

const block = { display: 'block', position: 'static', translate: 'none', left: 'auto', top: 'auto' }

describe('nudge (cleanup C2.2)', () => {
  it('moves a box with translate, adding to what it has', () => {
    expect(nudgeStyle(block, 12, -4)).toEqual({ translate: '12px -4px' })
    expect(nudgeStyle({ ...block, translate: '10px 5px' }, 2.04, 1)).toEqual({ translate: '12px 6px' })
    expect(nudgeStyle({ ...block, translate: '10px' }, 0, 3)).toEqual({ translate: '10px 3px' })
  })
  it('takes the override away when it comes back to its place', () => {
    expect(nudgeStyle({ ...block, translate: '10px 5px' }, -10, -5)).toEqual({ translate: null })
  })
  it('moves an inline box with position relative and left/top', () => {
    expect(nudgeStyle({ ...block, display: 'inline' }, 3, 4)).toEqual({ position: 'relative', left: '3px', top: '4px' })
    expect(nudgeStyle({ ...block, display: 'inline', position: 'relative', left: '3px', top: '4px' }, 1, 1)).toEqual({ position: 'relative', left: '4px', top: '5px' })
  })
  it('refuses one with its own position, and a move not in pixels', () => {
    for (const position of ['absolute', 'fixed', 'sticky']) expect(nudgeStyle({ ...block, position }, 1, 1)).toEqual({ refused: NUDGE_REFUSED })
    expect('refused' in nudgeStyle({ ...block, translate: '50% 0px' }, 1, 1)).toBe(true)
  })
  it('reads a nudge back, and resets it', () => {
    expect(nudgeOf({ translate: '12px -4px' })).toEqual({ x: 12, y: -4, by: 'translate' })
    expect(nudgeOf({ position: 'relative', left: '3px', top: '4px' })).toEqual({ x: 3, y: 4, by: 'offset' })
    expect(nudgeOf({ translate: '50% 0px' })).toBeNull()
    expect(nudgeOf(undefined)).toBeNull()
    expect(unnudge('translate')).toEqual({ translate: null })
    expect(unnudge('offset')).toEqual({ left: null, top: null })
  })
  it('get_slide says it plainly', () => {
    const out = forAgent({ html: { tag: 'div', style: { translate: '12px -4px' } } }) as unknown as { html: { nudge: unknown } }
    expect(out.html.nudge).toEqual({ x: 12, y: -4, unit: 'px', by: 'translate' })
  })
})

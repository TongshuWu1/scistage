import { describe, expect, it } from 'vitest'
import { altGuard } from '../src/main/altGuard'

const down = { type: 'keyDown', key: 'Alt' }
const up = { type: 'keyUp', key: 'Alt' }

describe('Alt during a stage drag never reaches the Windows menu bar', () => {
  it('swallows the key-up of an Alt pressed during the drag and let go after the drop', () => {
    const g = altGuard()
    g.setDragging(true)
    expect(g.swallow(down)).toBe(false)
    g.setDragging(false)
    expect(g.swallow(up)).toBe(true)
  })
  it('swallows it when Alt was already held as the drag began', () => {
    const g = altGuard()
    g.swallow(down)
    g.setDragging(true)
    g.setDragging(false)
    expect(g.swallow(up)).toBe(true)
  })
  it('swallows a key-up during the drag', () => {
    const g = altGuard()
    g.setDragging(true)
    g.swallow(down)
    expect(g.swallow(up)).toBe(true)
  })
  it('leaves Alt alone outside drags, so Alt still opens the menu', () => {
    const g = altGuard()
    g.setDragging(true)
    g.swallow(down)
    g.setDragging(false)
    g.swallow(up)
    g.swallow(down)
    expect(g.swallow(up)).toBe(false)
    expect(g.swallow({ type: 'keyUp', key: 'Shift' })).toBe(false)
  })
})

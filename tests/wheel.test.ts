import { describe, expect, it } from 'vitest'
import { slotAt } from '@core/wheel'
import { parseSettings } from '@core/appearance'

describe('quick wheel', () => {
  it('the middle cancels', () => {
    expect(slotAt(0, 0)).toBeNull()
    expect(slotAt(20, -20)).toBeNull()
    expect(slotAt(39, 0)).toBeNull()
    expect(slotAt(40, 0)).toBe(2)
  })
  it('eight directions, clockwise from the top', () => {
    const d = 100
    expect([[0, -d], [d, -d], [d, 0], [d, d], [0, d], [-d, d], [-d, 0], [-d, -d]].map(([x, y]) => slotAt(x!, y!))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })
  it('a slot reaches 22.5 degrees to each side, and distance does not matter', () => {
    const at = (deg: number, r = 120): number | null => slotAt(r * Math.sin((deg * Math.PI) / 180), -r * Math.cos((deg * Math.PI) / 180))
    expect([at(-22), at(22), at(23), at(67), at(68), at(337), at(338)]).toEqual([0, 0, 1, 1, 2, 7, 0])
    expect(at(90, 45)).toBe(2)
    expect(at(90, 2000)).toBe(2)
  })
})

describe('settings: the mini toolbar', () => {
  it('is on unless it was switched off', () => {
    expect(parseSettings(null).miniToolbar).toBe(true)
    expect(parseSettings('{"appearance":"dark"}')).toEqual({ appearance: 'dark', miniToolbar: true })
    expect(parseSettings('{"miniToolbar":false}').miniToolbar).toBe(false)
    expect(parseSettings('{"miniToolbar":"no"}').miniToolbar).toBe(true)
    expect(parseSettings('not json').miniToolbar).toBe(true)
  })
})

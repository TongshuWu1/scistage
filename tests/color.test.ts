import { describe, expect, it } from 'vitest'
import { distinctColors, hexToHsv, hsvToHex, hueAt } from '@core/color'

describe('colour wheel maths', () => {
  it('reads known colours', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 })
    expect(hexToHsv('#00FF00')).toEqual({ h: 120, s: 1, v: 1 })
    expect(hexToHsv('#0000ff')).toEqual({ h: 240, s: 1, v: 1 })
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 })
    expect(hexToHsv('#ffffff')).toEqual({ h: 0, s: 0, v: 1 })
    const grey = hexToHsv('#808080')!
    expect([grey.h, grey.s]).toEqual([0, 0])
    expect(grey.v).toBeCloseTo(128 / 255)
  })
  it('refuses anything that is not #rrggbb', () => {
    for (const bad of ['', 'red', '#fff', '#12345', '#1234567', 'theme:accent1', '#gggggg']) expect(hexToHsv(bad), bad).toBeNull()
  })
  it('writes known colours', () => {
    expect(hsvToHex({ h: 0, s: 1, v: 1 })).toBe('#ff0000')
    expect(hsvToHex({ h: 60, s: 1, v: 1 })).toBe('#ffff00')
    expect(hsvToHex({ h: 180, s: 1, v: 0.5 })).toBe('#008080')
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe('#ff0000')
    expect(hsvToHex({ h: -120, s: 1, v: 1 })).toBe('#0000ff')
    expect(hsvToHex({ h: 200, s: 2, v: -1 })).toBe('#000000')
  })
  it('every colour survives the round trip', () => {
    // A spread of colours over the whole cube, corners included.
    for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 51) {
      const hex = '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')
      expect(hsvToHex(hexToHsv(hex)!), hex).toBe(hex)
    }
  })
  it('hue of a point around the ring: 0 at the top, clockwise', () => {
    expect(hueAt(0, -10)).toBeCloseTo(0)
    expect(hueAt(10, 0)).toBeCloseTo(90)
    expect(hueAt(0, 10)).toBeCloseTo(180)
    expect(hueAt(-10, 0)).toBeCloseTo(270)
    expect(hueAt(-1, -100)).toBeGreaterThan(359)
  })
})

describe('colours that look alike', () => {
  const colors: Record<string, string> = { text: '#1f2328', heading: '#1b1f24', muted: '#5b6672', white: '#ffffff', onAccent: '#FFFFFF', blue: '#2563eb', odd: 'rebeccapurple', odd2: 'RebeccaPurple' }
  it('keeps the first of each look-alike group, in order', () => {
    expect(distinctColors(Object.keys(colors), (n) => colors[n]!)).toEqual(['text', 'muted', 'white', 'blue', 'odd'])
  })
  it('with no tolerance only identical colours are merged', () => {
    expect(distinctColors(Object.keys(colors), (n) => colors[n]!, 0)).toEqual(['text', 'heading', 'muted', 'white', 'blue', 'odd'])
  })
})

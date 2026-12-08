import { describe, expect, it } from 'vitest'
import { minContentSize, UI_SIZES, uiSizeSetting } from '../src/core/appearance'

describe('View > Interface size setting', () => {
  it('is 100 % when nothing is saved or the file is broken', () => {
    expect(uiSizeSetting(null)).toBe(1)
    expect(uiSizeSetting('{not json')).toBe(1)
    expect(uiSizeSetting('{"miniToolbar":false}')).toBe(1)
  })
  it('reads each offered size', () => {
    for (const f of UI_SIZES) expect(uiSizeSetting(JSON.stringify({ uiSize: f }))).toBe(f)
  })
  it('ignores sizes the menu does not offer', () => {
    expect(uiSizeSetting('{"uiSize":3}')).toBe(1)
    expect(uiSizeSetting('{"uiSize":"1.5"}')).toBe(1)
    expect(uiSizeSetting('{"uiSize":0.5}')).toBe(1)
  })
})

describe('smallest window (W6)', () => {
  const big = { width: 2560, height: 1400 }
  it('keeps 900 x 600 up to 125 % and gives the page 720 x 480 at 150 %', () => {
    expect(minContentSize(0.9, big)).toEqual({ width: 900, height: 600 })
    expect(minContentSize(1, big)).toEqual({ width: 900, height: 600 })
    expect(minContentSize(1.25, big)).toEqual({ width: 900, height: 600 })
    expect(minContentSize(1.5, big)).toEqual({ width: 1080, height: 720 })
  })
  it('never asks for more than the screen has', () => {
    expect(minContentSize(1.5, { width: 1000, height: 650 })).toEqual({ width: 1000, height: 650 })
  })
  it('treats a bad factor as 100 %', () => {
    expect(minContentSize(Number.NaN, big)).toEqual({ width: 900, height: 600 })
  })
})

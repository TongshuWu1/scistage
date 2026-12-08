import { describe, expect, it } from 'vitest'
import { UI_SIZES, uiSizeSetting } from '../src/core/appearance'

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

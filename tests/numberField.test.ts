import { describe, expect, it } from 'vitest'
import { evaluate, formatNumber, scrub, settle, stepBy } from '@core/numberField'

describe('what typed text means', () => {
  it('reads numbers and simple sums', () => {
    expect(evaluate('184')).toBe(184)
    expect(evaluate(' 12.5 ')).toBe(12.5)
    expect(evaluate('12,5')).toBe(12.5)
    expect(evaluate('.5')).toBe(0.5)
    expect(evaluate('-40')).toBe(-40)
    expect(evaluate('1920/2')).toBe(960)
    expect(evaluate('1920 / 2 - 100')).toBe(860)
    expect(evaluate('2+3*4')).toBe(14)
    expect(evaluate('(2+3)*4')).toBe(20)
    expect(evaluate('-(2+3)*-2')).toBe(10)
    expect(evaluate('10-4-3')).toBe(3)
    expect(evaluate('100/4/5')).toBe(5)
    expect(evaluate('3 × 4 ÷ 2')).toBe(6)
  })
  it('continues from the current value after a leading + * or /', () => {
    expect(evaluate('+40', 184)).toBe(224)
    expect(evaluate('*2', 184)).toBe(368)
    expect(evaluate('/2', 184)).toBe(92)
    expect(evaluate('+40', -10)).toBe(30)
    expect(evaluate('-40', 184)).toBe(-40)
    expect(evaluate('+40')).toBeNull()
  })
  it('rejects everything else', () => {
    for (const bad of ['', '  ', 'abc', '12px', '1e3', '2**3', '1+', '(1+2', '1+2)', '()', '1 2', '0x10', '1/0', '0/0', 'alert(1)', 'constructor', '1;2', '__proto__', '1..2', '(((((((((((((((((((((1)))))))))))))))))))))']) {
      expect(evaluate(bad, 5), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('limits and rounding', () => {
  it('keeps values inside the limits, with the digits the step implies', () => {
    expect(settle(12.6)).toBe(13)
    expect(settle(12.64, { step: 0.1 })).toBe(12.6)
    expect(settle(-5, { min: 0 })).toBe(0)
    expect(settle(150, { min: 0, max: 100 })).toBe(100)
    expect(settle(1.23456, { decimals: 2 })).toBe(1.23)
    expect(Object.is(settle(-0.2), -0)).toBe(false)
  })
  it('steps with the arrow keys', () => {
    expect(stepBy(10, 1)).toBe(11)
    expect(stepBy(10, -1, {}, true)).toBe(0)
    expect(stepBy(1.3, 1, { step: 0.1 })).toBe(1.4)
    expect(stepBy(0, -1, { min: 0 })).toBe(0)
  })
  it('writes numbers plainly', () => {
    expect(formatNumber(184)).toBe('184')
    expect(formatNumber(1.5)).toBe('1.5')
    expect(formatNumber(0.30000000000000004)).toBe('0.3')
    expect(formatNumber(-0)).toBe('0')
    expect(formatNumber(Number.NaN)).toBe('')
  })
})

describe('dragging a number', () => {
  it('moves one step every two pixels, from where the drag began', () => {
    expect(scrub(100, 0)).toBe(100)
    expect(scrub(100, 20)).toBe(110)
    expect(scrub(100, -7)).toBe(97)
    expect(scrub(100, 7)).toBe(103)
    expect(scrub(100, 1)).toBe(100)
    expect(scrub(1.3, 10, { step: 0.1 })).toBe(1.8)
  })
  it('is ten times finer with Shift', () => {
    expect(scrub(100, 20, {}, { fine: true })).toBe(101)
    expect(scrub(100, 10, {}, { fine: true })).toBe(100.5)
    expect(scrub(1.3, 10, { step: 0.1 }, { fine: true })).toBe(1.35)
  })
  it('snaps to steps of ten with Ctrl', () => {
    expect(scrub(103, 0, {}, { snap: true })).toBe(100)
    expect(scrub(103, 20, {}, { snap: true })).toBe(110)
    expect(scrub(103, 31, {}, { snap: true })).toBe(120)
    expect(scrub(1.3, 10, { step: 0.1 }, { snap: true })).toBe(2)
  })
  it('stays inside the limits', () => {
    expect(scrub(5, -100, { min: 0 })).toBe(0)
    expect(scrub(95, 100, { min: 0, max: 100 })).toBe(100)
  })
})

/**
 * The arithmetic behind number fields in the Properties panel: what typed text means,
 * how far a drag moves a value, and how a value is written. No DOM here, so it can be tested.
 */

/**
 * What the text typed into a number field means, or null when it is not a number or simple sum.
 *
 * Accepts numbers, + - * / and brackets: "1920/2", "(100+40)*2", "-12.5". Text that starts with
 * + * or / continues from the current value: "+40" adds 40, "*2" doubles it. (A leading minus is a
 * negative number, because "-40" has to be a way to type minus forty.) Nothing is ever run as code.
 */
export function evaluate(text: string, current: number | null = null): number | null {
  // A gap between two digits is two numbers, not one.
  if (/[\d.]\s+[\d.]/.test(text)) return null
  let src = text.replace(/\s+/g, '').replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
  if (src === '') return null
  if (/^[+*/]/.test(src)) {
    if (current === null) return null
    src = `(${current})${src}`
  }
  let i = 0
  let depth = 0
  const peek = (): string => src[i] ?? ''

  const number = (): number | null => {
    const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i))
    if (!m) return null
    i += m[0].length
    return Number(m[0])
  }
  const factor = (): number | null => {
    if (peek() === '-' || peek() === '+') {
      const sign = src[i++] === '-' ? -1 : 1
      const v = factor()
      return v === null ? null : sign * v
    }
    if (peek() === '(') {
      // Deep nesting is never a real sum; refuse it rather than recurse without end.
      if (++depth > 20) return null
      i++
      const v = sum()
      if (v === null || peek() !== ')') return null
      i++
      depth--
      return v
    }
    return number()
  }
  const product = (): number | null => {
    let v = factor()
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const op = src[i++]
      const r = factor()
      if (r === null) return null
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  function sum(): number | null {
    let v = product()
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const op = src[i++]
      const r = product()
      if (r === null) return null
      v = op === '+' ? v + r : v - r
    }
    return v
  }

  const v = sum()
  return v !== null && i === src.length && Number.isFinite(v) ? v : null
}

export interface NumberRules {
  min?: number
  max?: number
  /** One arrow-key press, and the grid that Ctrl snaps a drag to. Default 1. */
  step?: number
  /** Digits after the point that are kept. Default: none when step is a whole number, else those of step (at most 3). */
  decimals?: number
}

const decimalsOf = (r: NumberRules): number => {
  if (r.decimals !== undefined) return r.decimals
  const s = String(r.step ?? 1)
  const at = s.indexOf('.')
  return at < 0 ? 0 : Math.min(3, s.length - at - 1)
}

/** A value brought inside the field's limits and rounded to the digits it keeps. */
export function settle(value: number, rules: NumberRules = {}): number {
  const f = 10 ** decimalsOf(rules)
  let v = Math.round(value * f) / f
  if (rules.min !== undefined) v = Math.max(rules.min, v)
  if (rules.max !== undefined) v = Math.min(rules.max, v)
  // Never "-0".
  return v === 0 ? 0 : v
}

/** Pixels the pointer travels for one step while dragging a number. */
export const SCRUB_PIXELS = 2

/**
 * The value after dragging a number field sideways by dx pixels from where the drag began.
 * Every two whole pixels is one step. Shift makes it ten times finer, Ctrl snaps the result to whole steps of ten.
 */
export function scrub(start: number, dx: number, rules: NumberRules = {}, keys: { fine?: boolean; snap?: boolean } = {}): number {
  const step = rules.step ?? 1
  const perPixel = (step / SCRUB_PIXELS) * (keys.fine ? 0.1 : 1)
  let v = start + dx * perPixel
  if (keys.snap) {
    const grid = step * 10
    v = Math.round(v / grid) * grid
  } else if (!keys.fine) {
    // Whole steps only, counted the same way to the left and to the right.
    v = start + Math.trunc((dx * perPixel) / step) * step
  }
  // A fine drag may land between steps, so it keeps one more digit than the field usually shows.
  return settle(v, keys.fine ? { ...rules, decimals: Math.min(3, decimalsOf(rules) + 1) } : rules)
}

/** One arrow-key press: a step up or down, ten with Shift. */
export function stepBy(value: number, direction: 1 | -1, rules: NumberRules = {}, big = false): number {
  return settle(value + direction * (rules.step ?? 1) * (big ? 10 : 1), rules)
}

/** A number as a field shows it: no trailing zeros, at most three digits after the point. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return ''
  const v = Math.round(value * 1000) / 1000
  return String(v === 0 ? 0 : v)
}

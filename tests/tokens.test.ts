import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../src/renderer/src/theme/tokens.css'), 'utf8')

/** The colour tokens, by name: the first :root block of the file. */
function tokens(): Record<string, string> {
  const block = css.match(/:root\s*{([^}]*)}/)?.[1]
  if (!block) throw new Error('tokens.css has no :root block')
  return Object.fromEntries([...block.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6})\s*;/g)].map((m) => [m[1]!, m[2]!]))
}

/** WCAG 2 relative luminance and contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Text that people read: at least 4.5 to 1. [foreground, background] */
const TEXT_PAIRS: [string, string][] = [
  ['--text', '--bg-surface'],
  ['--text', '--bg-app'],
  ['--text', '--bg-sunken'],
  ['--text', '--bg-hover'],
  ['--text', '--bg-active'],
  ['--text-muted', '--bg-surface'],
  ['--text-muted', '--bg-sunken'],
  ['--text-muted', '--bg-hover'],
  ['--text-muted', '--bg-app'],
  // Hints on the canvas around the slide (spec V8), at its lightest point.
  ['--text-muted', '--canvas-center'],
  ['--on-accent', '--accent'],
  // --accent is a fill (spec V9); lines and text on the panels use --accent-text.
  ['--accent-text', '--bg-surface'],
  ['--accent-text', '--bg-app'],
  ['--accent-text', '--bg-sunken'],
  ['--accent-text', '--bg-hover'],
  ['--on-accent-soft', '--accent-soft'],
  ['--danger', '--bg-surface'],
  ['--success', '--bg-surface'],
  ['--warning', '--bg-surface']
]
/** Outlines of controls, and disabled text: at least 3 to 1. */
const OUTLINE_PAIRS: [string, string][] = [
  // The outline is judged against the surface around the control and against the field's own sunken fill.
  ['--border-control', '--bg-surface'],
  ['--border-control', '--bg-sunken'],
  ['--text-disabled', '--bg-surface'],
  ['--accent', '--bg-app'],
  // A selection that pokes past the slide must still show on the canvas.
  ['--accent', '--canvas-center'],
  ['--accent', '--canvas-edge'],
  ['--accent-text', '--canvas-center'],
  ['--accent-text', '--canvas-edge'],
  // The selected row and the pressed chip: an outline on the soft accent fill, and on the pressed grey.
  ['--accent-text', '--accent-soft'],
  ['--accent-text', '--bg-active']
]

describe('colour tokens', () => {
  const t = tokens()

  it('keeps the greys neutral, R = G = B (spec V9)', () => {
    for (const name of ['--bg-app', '--bg-surface', '--bg-sunken', '--bg-hover', '--bg-active', '--border', '--border-control', '--text', '--text-muted', '--text-disabled', '--canvas-center', '--canvas-edge']) {
      const h = t[name]!
      expect(h.slice(1, 3) === h.slice(3, 5) && h.slice(3, 5) === h.slice(5, 7), name).toBe(true)
    }
  })

  it('white reads on the accent fill (spec V9)', () => {
    expect(contrast('#ffffff', t['--accent']!)).toBeGreaterThanOrEqual(4.5)
  })

  it('defines every colour token', () => {
    for (const name of ['--bg-app', '--bg-surface', '--bg-sunken', '--bg-hover', '--bg-active', '--border', '--border-control', '--text', '--text-muted', '--text-disabled', '--accent', '--on-accent', '--accent-text', '--accent-soft', '--on-accent-soft', '--danger', '--success', '--warning', '--canvas-center', '--canvas-edge']) {
      expect(t[name], name).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it.each(TEXT_PAIRS)('%s on %s is readable (4.5:1)', (fg, bg) => {
    expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(OUTLINE_PAIRS)('%s on %s is visible (3:1)', (fg, bg) => {
    expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(3)
  })
})

describe('canvas', () => {
  it('lifts in the middle: the centre is lighter than the edge (spec V8)', () => {
    const t = tokens()
    expect(luminance(t['--canvas-center']!)).toBeGreaterThan(luminance(t['--canvas-edge']!))
  })
  it('keeps the slide ring and selection as tokens, not colour values in app.css', () => {
    expect(css).toMatch(/--slide-ring:\s*rgba\(255, 255, 255, \.08\)/)
    expect(css).toMatch(/--selection:\s*color-mix\(in srgb, var\(--accent-text\) 85%, transparent\)/)
  })
})

describe('contrast', () => {
  it('the contrast maths is right (black on white is 21)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
  })
})

describe('window background', () => {
  it('matches --bg-app, so the window shows the right colour before the page draws', async () => {
    const { WINDOW_BACKGROUND } = await import('../src/core/appearance')
    expect(WINDOW_BACKGROUND).toBe(tokens()['--bg-app'])
  })
})

describe('settings file', () => {
  it('ignores an appearance choice from the time when there was a light theme, and keeps the rest', async () => {
    const { parseSettings } = await import('../src/core/appearance')
    expect(parseSettings(null)).toEqual({ miniToolbar: true })
    expect(parseSettings('{not json')).toEqual({ miniToolbar: true })
    expect(parseSettings('{"appearance":"light","miniToolbar":false}')).toEqual({ miniToolbar: false })
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '../src/renderer/src/theme/tokens.css'), 'utf8')

/** The colour tokens of one theme block, by name. */
function tokens(theme: 'light' | 'dark'): Record<string, string> {
  const block = css.match(new RegExp(`\\[data-theme='${theme}'\\]\\s*{([^}]*)}`))?.[1]
  if (!block) throw new Error(`tokens.css has no block for the ${theme} theme`)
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
  ['--on-accent', '--accent'],
  ['--accent', '--bg-surface'],
  ['--on-accent-soft', '--accent-soft'],
  ['--danger', '--bg-surface'],
  ['--success', '--bg-surface'],
  ['--warning', '--bg-surface']
]
/** Outlines of controls, and disabled text: at least 3 to 1. */
const OUTLINE_PAIRS: [string, string][] = [
  // The outline is judged against the surface around the control. Against the field's own sunken
  // fill the light theme reaches only 2.8 (reported to the design thread, their call).
  ['--border-control', '--bg-surface'],
  ['--text-disabled', '--bg-surface'],
  ['--accent', '--bg-app']
]

describe.each(['light', 'dark'] as const)('%s theme tokens', (theme) => {
  const t = tokens(theme)

  it('defines every colour token', () => {
    for (const name of ['--bg-app', '--bg-surface', '--bg-sunken', '--bg-hover', '--bg-active', '--border', '--border-control', '--text', '--text-muted', '--text-disabled', '--accent', '--on-accent', '--accent-soft', '--on-accent-soft', '--danger', '--success', '--warning']) {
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

describe('the two themes', () => {
  it('define the same set of tokens, so nothing is missing in one of them', () => {
    expect(Object.keys(tokens('dark')).sort()).toEqual(Object.keys(tokens('light')).sort())
  })

  it('the contrast maths is right (black on white is 21)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
  })
})

describe('window background', () => {
  it('matches --bg-app, so the window shows the right colour before the page draws', async () => {
    const { WINDOW_BACKGROUND } = await import('../src/core/appearance')
    expect(WINDOW_BACKGROUND.light).toBe(tokens('light')['--bg-app'])
    expect(WINDOW_BACKGROUND.dark).toBe(tokens('dark')['--bg-app'])
  })
})

describe('appearance setting', () => {
  it('falls back to Light for a missing, broken or unknown settings file', async () => {
    const { parseSettings, resolveTheme } = await import('../src/core/appearance')
    expect(parseSettings(null).appearance).toBe('light')
    expect(parseSettings('{not json').appearance).toBe('light')
    expect(parseSettings('{"appearance":"pink"}').appearance).toBe('light')
    expect(parseSettings('{"appearance":"dark"}').appearance).toBe('dark')
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
  })
})

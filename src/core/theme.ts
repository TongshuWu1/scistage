import { z } from 'zod'

/** A file in the project's assets folder, e.g. "assets/3f9a1c2e-robot.png". Never a path outside it. */
export const AssetRef = z.string().regex(/^assets\/[A-Za-z0-9._-]+$/, 'must be a file directly inside assets/')

// ---- colours ------------------------------------------------------------------

export const THEME_COLORS = ['background', 'surface', 'text', 'heading', 'muted', 'link', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'onAccent'] as const
export type ThemeColorName = (typeof THEME_COLORS)[number]

/** Names shown to people, e.g. in the colour picker and the Format panel. */
export const COLOR_LABELS: Record<ThemeColorName, string> = {
  background: 'Background',
  surface: 'Surface',
  text: 'Text',
  heading: 'Heading',
  muted: 'Muted',
  link: 'Link',
  accent1: 'Accent 1',
  accent2: 'Accent 2',
  accent3: 'Accent 3',
  accent4: 'Accent 4',
  accent5: 'Accent 5',
  accent6: 'Accent 6',
  onAccent: 'On accent'
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a colour like #1f2328')

// ---- fonts --------------------------------------------------------------------

/** Font choices that follow the theme. "heading" is whichever of sans and serif the theme uses for titles. */
export const FONT_SLOTS = ['sans', 'serif', 'mono', 'heading'] as const
export type FontSlot = (typeof FONT_SLOTS)[number]

/** Fonts that ship inside the app (SIL Open Font License), so slides look the same on every computer. */
export const BUNDLED_FONTS = ['Source Sans 3', 'Source Serif 4', 'Source Code Pro'] as const
/** Fonts that come with Windows. They may be missing elsewhere, where the fallback is used. */
export const SYSTEM_FONTS = ['Segoe UI', 'Calibri', 'Arial', 'Cambria', 'Georgia', 'Times New Roman', 'Consolas', 'Cascadia Mono'] as const
export const FONT_FAMILIES = [...BUNDLED_FONTS, ...SYSTEM_FONTS] as const
export type FontFamily = (typeof FONT_FAMILIES)[number]

/** A text font: a theme slot, or one named family from the allowed list. */
export const FontChoice = z.enum([...FONT_SLOTS, ...FONT_FAMILIES])
export type FontChoice = z.infer<typeof FontChoice>

const GENERIC: Record<FontFamily, 'sans-serif' | 'serif' | 'monospace'> = {
  'Source Sans 3': 'sans-serif',
  'Source Serif 4': 'serif',
  'Source Code Pro': 'monospace',
  'Segoe UI': 'sans-serif',
  Calibri: 'sans-serif',
  Arial: 'sans-serif',
  Cambria: 'serif',
  Georgia: 'serif',
  'Times New Roman': 'serif',
  Consolas: 'monospace',
  'Cascadia Mono': 'monospace'
}
const FALLBACK = {
  'sans-serif': "'Source Sans 3 Variable', 'Segoe UI', Arial, sans-serif",
  serif: "'Source Serif 4 Variable', Cambria, Georgia, serif",
  monospace: "'Source Code Pro Variable', Consolas, 'Courier New', monospace"
} as const

/** CSS font-family for one named family, with fallbacks of the same kind. */
export function familyStack(family: FontFamily): string {
  const fallback = FALLBACK[GENERIC[family]]
  // The bundled fonts are variable fonts, registered under "<name> Variable".
  if ((BUNDLED_FONTS as readonly string[]).includes(family)) return `'${family} Variable', '${family}', ${fallback}`
  return `'${family}', ${fallback}`
}

// ---- backgrounds --------------------------------------------------------------

/** What is behind a slide's objects. "theme" on a slide means: whatever the theme says. */
export const Background = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('theme') }),
  z.object({ kind: z.literal('color'), color: z.string() }),
  z.object({ kind: z.literal('gradient'), from: z.string(), to: z.string(), angle: z.number().default(180) }),
  z.object({ kind: z.literal('image'), src: AssetRef, fit: z.enum(['cover', 'contain']).default('cover') })
])
export type Background = z.infer<typeof Background>

// ---- the theme ----------------------------------------------------------------

const colorsShape = Object.fromEntries(THEME_COLORS.map((n) => [n, hex])) as Record<ThemeColorName, typeof hex>

const family = z.enum(FONT_FAMILIES)

const ThemeShape = z.object({
  name: z.string(),
  colors: z.object(colorsShape),
  /** Which family fills each font slot. */
  fonts: z.object({ sans: family, serif: family, mono: family }),
  headingFont: z.enum(['sans', 'serif']),
  /** Background of every slide that does not set its own. kind "theme" = the plain background colour. */
  background: Background,
  /**
   * An imported HTML deck's own colour variables (--accent: #c0392b) as named theme colours (spec I 3.3).
   * They are written after the deck's stylesheet, so changing one here wins everywhere the deck uses it.
   */
  extra: z
    .array(
      z.object({
        name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
        label: z.string(),
        value: z.string(),
        cssVar: z.string().regex(/^--[A-Za-z0-9_-]+$/)
      })
    )
    .optional()
})
export type Theme = z.infer<typeof ThemeShape>

const SOURCE_FONTS = { sans: 'Source Sans 3', serif: 'Source Serif 4', mono: 'Source Code Pro' } as const

export const CLEAN_LIGHT: Theme = {
  name: 'Clean Light',
  colors: {
    background: '#ffffff',
    surface: '#f2f4f7',
    text: '#1f2328',
    heading: '#1b1f24',
    muted: '#5b6672',
    link: '#1a5fb4',
    accent1: '#2563eb',
    accent2: '#d97706',
    accent3: '#0f8a6c',
    accent4: '#d1383d',
    accent5: '#7c4ddb',
    accent6: '#5b6672',
    onAccent: '#ffffff'
  },
  fonts: SOURCE_FONTS,
  headingFont: 'sans',
  background: { kind: 'theme' }
}

export const CLEAN_DARK: Theme = {
  name: 'Clean Dark',
  colors: {
    background: '#14171c',
    surface: '#232830',
    text: '#e6e9ee',
    heading: '#ffffff',
    muted: '#9aa4b2',
    link: '#7ab4ff',
    accent1: '#6ea0ff',
    accent2: '#f5b83d',
    accent3: '#3ecfa4',
    accent4: '#ff7b72',
    accent5: '#b596ff',
    accent6: '#9aa4b2',
    onAccent: '#0d1117'
  },
  fonts: SOURCE_FONTS,
  headingFont: 'sans',
  background: { kind: 'theme' }
}

/** Modelled on the palette of the RL guest lecture deck that started this project. */
export const WARM_PAPER: Theme = {
  name: 'Warm Paper',
  colors: {
    background: '#fbf8f3',
    surface: '#fffcf7',
    text: '#2b1a0c',
    heading: '#4a2a10',
    muted: '#7a5a3a',
    link: '#2357d8',
    accent1: '#2357d8',
    accent2: '#e9a400',
    accent3: '#0f8a6c',
    accent4: '#c43d26',
    accent5: '#b8862f',
    accent6: '#6b5644',
    onAccent: '#ffffff'
  },
  fonts: SOURCE_FONTS,
  headingFont: 'serif',
  background: { kind: 'gradient', from: '#fbf8f3', to: '#eadfcd', angle: 115 }
}

export const HIGH_CONTRAST: Theme = {
  name: 'High Contrast',
  colors: {
    background: '#000000',
    surface: '#1c1c1c',
    text: '#ffffff',
    heading: '#ffffff',
    muted: '#d6d6d6',
    link: '#7fd0ff',
    accent1: '#ffd400',
    accent2: '#00e0ff',
    accent3: '#7dff5c',
    accent4: '#ff8a80',
    accent5: '#ff9bf0',
    accent6: '#ffffff',
    onAccent: '#000000'
  },
  fonts: SOURCE_FONTS,
  headingFont: 'sans',
  background: { kind: 'theme' }
}

export const BUILT_IN_THEMES: readonly Theme[] = [CLEAN_LIGHT, CLEAN_DARK, WARM_PAPER, HIGH_CONTRAST]

/** Projects saved before themes existed open with Clean Light. */
export const Theme = ThemeShape.default(CLEAN_LIGHT)

// ---- resolving ----------------------------------------------------------------

const PREFIX = 'theme:'

export const themeRef = (name: ThemeColorName): string => PREFIX + name

/** The theme colour a value points to, "unknown" for a theme reference with a wrong name, or null for a plain colour. */
export function themeColorName(value: string): ThemeColorName | 'unknown' | null {
  if (!value.startsWith(PREFIX)) return null
  const name = value.slice(PREFIX.length)
  return (THEME_COLORS as readonly string[]).includes(name) ? (name as ThemeColorName) : 'unknown'
}

/** Turn a stored colour into a CSS colour. Theme references follow the theme; an unknown name falls back to the text colour. */
export function resolveColor(value: string, theme: Theme): string {
  const name = themeColorName(value)
  if (name === null) return value
  return name === 'unknown' ? theme.colors.text : theme.colors[name]
}

/** What to call a colour in the interface: "Accent 1" for a theme colour, otherwise the value itself. */
export function colorLabel(value: string): string {
  const name = themeColorName(value)
  if (name === null) return value
  return name === 'unknown' ? `Unknown theme color "${value.slice(PREFIX.length)}"` : COLOR_LABELS[name]
}

/** CSS font-family for a font choice under a theme. */
export function resolveFont(font: FontChoice, theme: Theme): string {
  if (font === 'heading') return familyStack(theme.fonts[theme.headingFont])
  if (font === 'sans' || font === 'serif' || font === 'mono') return familyStack(theme.fonts[font])
  return familyStack(font)
}

/**
 * CSS `background` for a slide. urlOf turns "assets/…" into something the page can load;
 * the editor and an exported file do that differently.
 */
export function backgroundCss(slideBackground: Background, theme: Theme, urlOf: (src: string) => string): string {
  const bg = slideBackground.kind === 'theme' ? theme.background : slideBackground
  const base = theme.colors.background
  switch (bg.kind) {
    case 'theme':
      return base
    case 'color':
      return resolveColor(bg.color, theme)
    case 'gradient':
      return `linear-gradient(${bg.angle}deg, ${resolveColor(bg.from, theme)}, ${resolveColor(bg.to, theme)})`
    case 'image':
      return `url("${urlOf(bg.src)}") center / ${bg.fit} no-repeat, ${base}`
  }
}

/** True when two themes have the same colours, fonts and background (the name does not count). */
export function sameTheme(a: Theme, b: Theme): boolean {
  return JSON.stringify({ ...a, name: '' }) === JSON.stringify({ ...b, name: '' })
}

/** What the "any colour" box shows before a colour is chosen, and the example in its text field. */
export const BLANK_HEX = '#ffffff'
export const EXAMPLE_HEX = '#1f2328'
/** The fill a shape gets back when "No fill" is switched off. */
export const DEFAULT_SHAPE_FILL = '#dbe7fb'
/** The colour shadows start with, offered first in the shadow colour picker. */
export const SHADOW_BLACK = '#000000'

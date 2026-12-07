/** The look of the app's own interface (never of the slides): light, dark, or whatever Windows is set to. */
export type Appearance = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const APPEARANCES: { value: Appearance; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match Windows' }
]

export const DEFAULT_APPEARANCE: Appearance = 'light'

export const isAppearance = (v: unknown): v is Appearance => v === 'light' || v === 'dark' || v === 'system'

/** Which theme is shown: the choice itself, or for "Match Windows" what the system uses now. */
export const resolveTheme = (choice: Appearance, systemIsDark: boolean): ResolvedTheme => (choice === 'system' ? (systemIsDark ? 'dark' : 'light') : choice)

/**
 * The window's background before the page has drawn, so a dark window never flashes white.
 * Must equal --bg-app in theme/tokens.css (a unit test checks that).
 */
export const WINDOW_BACKGROUND: Record<ResolvedTheme, string> = { light: '#eceef2', dark: '#121417' }

/** Reads the settings file's text. Anything unreadable or unknown gives the default. */
export function parseSettings(text: string | null): { appearance: Appearance; miniToolbar: boolean } {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['appearance'] : undefined
    // The mini toolbar is on unless it was switched off.
    const mini = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['miniToolbar'] !== false : true
    return { appearance: isAppearance(a) ? a : DEFAULT_APPEARANCE, miniToolbar: mini }
  } catch {
    return { appearance: DEFAULT_APPEARANCE, miniToolbar: true }
  }
}

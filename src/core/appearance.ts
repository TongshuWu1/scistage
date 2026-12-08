/**
 * The app's own interface is dark, always (the slides are not: they follow the deck's theme).
 * This is the window's background before the page has drawn, so the window never flashes white.
 * Must equal --bg-app in theme/tokens.css (a unit test checks that).
 */
export const WINDOW_BACKGROUND = '#282828'

/**
 * Reads the settings file's text. Anything unreadable or unknown gives the default.
 * An "appearance" entry from the time when there was a light theme is ignored.
 */
export function parseSettings(text: string | null): { miniToolbar: boolean } {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    // The mini toolbar is on unless it was switched off.
    return { miniToolbar: raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['miniToolbar'] !== false : true }
  } catch {
    return { miniToolbar: true }
  }
}

/** "Allow AI apps on this PC to edit my presentations" (spec M1). Off unless it was switched on. */
export function aiAccessSetting(text: string | null): boolean {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    return !!raw && typeof raw === 'object' && (raw as Record<string, unknown>)['aiAccess'] === true
  } catch {
    return false
  }
}

/** "Download updates automatically" (About SciStage): on unless the person turned it off. */
export function autoUpdateSetting(text: string | null): boolean {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    return !(raw && typeof raw === 'object' && (raw as Record<string, unknown>)['autoUpdate'] === false)
  } catch {
    return true
  }
}

/** View > Interface size (UI audit W3): how large the app's own interface is drawn. The slide show and exports are not affected. */
export const UI_SIZES = [0.9, 1, 1.1, 1.25, 1.5] as const

/** The interface size from the settings file: one of UI_SIZES, else 100 %. */
export function uiSizeSetting(text: string | null): number {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['uiSize'] : null
    return typeof v === 'number' && (UI_SIZES as readonly number[]).includes(v) ? v : 1
  } catch {
    return 1
  }
}

/** Folders the person allowed Claude to take pictures and video from, always (spec M2). */
export function aiFoldersSetting(text: string | null): string[] {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    const list = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['aiFolders'] : null
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string' && f !== '') : []
  } catch {
    return []
  }
}

/** The smallest page the editor is laid out for, in page (CSS) pixels: W6's smallest case. */
export const MIN_PAGE = { width: 720, height: 480 } as const
/** The smallest window size of old, kept at the normal interface sizes. */
export const MIN_CONTENT = { width: 900, height: 600 } as const

/**
 * The main window's smallest content size (device-independent pixels) at an interface size `factor`: never
 * less than 900 x 600, and never less than a 720 x 480 page at that size (150 %: 1080 x 720), but never larger
 * than the screen's work area `work` (content size there, frame already taken off).
 */
export function minContentSize(factor: number, work: { width: number; height: number }): { width: number; height: number } {
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1
  return {
    width: Math.max(1, Math.min(Math.floor(work.width), Math.max(MIN_CONTENT.width, Math.ceil(MIN_PAGE.width * f)))),
    height: Math.max(1, Math.min(Math.floor(work.height), Math.max(MIN_CONTENT.height, Math.ceil(MIN_PAGE.height * f))))
  }
}

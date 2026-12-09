/**
 * SciStage in the tray (spec M4): the rules that need no Electron, so unit tests can check them.
 */

/** R1: tray mode only while AI apps may connect AND the person keeps the tray setting on. Read live, every time. */
export function trayModeActive(s: { aiAccess: boolean; keepInTray: boolean }): boolean {
  return s.aiAccess && s.keepInTray
}

/**
 * What the main window's X (or Alt+F4) does. R2: hide in tray mode. R6: a real quit always closes.
 * R7: while a slide show runs, X is as it was before tray mode.
 */
export function closeAction(s: { trayMode: boolean; quitting: boolean; presenting: boolean }): 'hide' | 'close' {
  return s.trayMode && !s.quitting && !s.presenting ? 'hide' : 'close'
}

/** Which kind of AI app a connection is, from what its bridge said at hello. */
export type AppKind = 'desktop' | 'code' | 'other'

export function appKind(meta: { route?: string; mcpClient?: string }, desktopRoute: string, isDesktop: (name: string | undefined) => boolean): AppKind {
  if (meta.route === desktopRoute || isDesktop(meta.mcpClient)) return 'desktop'
  if (/claude[-_ ]?code/i.test(meta.mcpClient ?? '')) return 'code'
  return 'other'
}

/** The status line in the tray menu and tooltip (spec M4 section 2). */
export function trayStatus(kinds: AppKind[]): string {
  if (kinds.includes('desktop')) return 'Claude Desktop is connected'
  if (kinds.includes('code')) return 'Claude Code is connected'
  if (kinds.length > 0) return 'An AI app is connected'
  return 'No AI app connected'
}

export interface TrayMenuItem {
  label: string
  kind: 'open' | 'status' | 'changes' | 'separator' | 'quit'
  enabled: boolean
}

/** The tray menu, top to bottom (spec M4 section 2). */
export function trayMenu(s: { kinds: AppKind[]; hidden: boolean; changes: number }): TrayMenuItem[] {
  const items: TrayMenuItem[] = [
    { label: 'Open SciStage', kind: 'open', enabled: true },
    { label: trayStatus(s.kinds), kind: 'status', enabled: false }
  ]
  if (s.hidden && s.changes > 0) items.push({ label: changesLine(s.changes), kind: 'changes', enabled: false })
  items.push({ label: '', kind: 'separator', enabled: false }, { label: 'Quit SciStage', kind: 'quit', enabled: true })
  return items
}

export const changesLine = (n: number): string => `${n} ${n === 1 ? 'change' : 'changes'} while in the tray`

/**
 * R9: the changes an AI app made while the window was in the tray. A change is one undo step from an AI app,
 * counted between hide and show; the count starts again at each hide and is handed over (then cleared) at show.
 */
export interface TrayChanges {
  hidden: boolean
  count: number
}
export type TrayEvent = { type: 'hide' } | { type: 'change' } | { type: 'show' }

export function trayChanges(s: TrayChanges, e: TrayEvent): TrayChanges {
  switch (e.type) {
    case 'hide':
      return { hidden: true, count: 0 }
    case 'change':
      return s.hidden ? { hidden: true, count: s.count + 1 } : s
    case 'show':
      return { hidden: false, count: 0 }
  }
}

/** The toast on return (R9). */
export function trayToast(count: number, client: string): string {
  return `${client} made ${count} ${count === 1 ? 'change' : 'changes'} while SciStage was in the tray`
}

/** R10: the one-time Windows notification at the first hide. */
export const FIRST_HIDE_NOTICE = 'SciStage is still running so Claude can keep working. Click the tray icon to open it, right-click to quit.'

/**
 * Without a stored choice: on, except on Linux, where many desktops (GNOME without the AppIndicator extension)
 * show no tray icons, so a hidden window would have no way back.
 */
export const keepInTrayDefault = (platform: string): boolean => platform !== 'linux'

/** "Keep SciStage in the tray when I close the window": the stored choice, else the platform's default. */
export function keepInTraySetting(text: string | null, platform: string): boolean {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)['keepInTray'] : undefined
    return typeof v === 'boolean' ? v : keepInTrayDefault(platform)
  } catch {
    return keepInTrayDefault(platform)
  }
}

/** R10: whether the first-hide notification was already shown on this install. */
export function trayNoticeShownSetting(text: string | null): boolean {
  try {
    const raw: unknown = text ? JSON.parse(text) : null
    return !!raw && typeof raw === 'object' && (raw as Record<string, unknown>)['trayNoticeShown'] === true
  } catch {
    return false
  }
}

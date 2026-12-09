import { app, nativeTheme } from 'electron'
import { readFileSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { aiAccessSetting, aiFoldersSetting, autoUpdateSetting, parseSettings, uiSizeSetting, WINDOW_BACKGROUND } from '../core/appearance'
import { keepInTraySetting, trayNoticeShownSetting } from '../core/tray'

/**
 * The app's settings (settings.json in the app's data folder) and its look. The interface is
 * dark, always, so the native menus, dialogs, the title bar and scrollbars are told to be dark too.
 */
export function setupAppearance(): { background: () => string; miniToolbar: () => boolean; setMiniToolbar: (on: boolean) => void; aiAccess: () => boolean; setAiAccess: (on: boolean) => void; aiFolders: () => string[]; setAiFolders: (folders: string[]) => void; keepInTray: () => boolean; setKeepInTray: (on: boolean) => void; trayNoticeShown: () => boolean; setTrayNoticeShown: () => void; autoUpdate: () => boolean; setAutoUpdate: (on: boolean) => void; uiSize: () => number; setUiSize: (size: number) => void } {
  const file = join(app.getPath('userData'), 'settings.json')
  let text: string | null = null
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    // No settings yet: the defaults apply.
  }
  let mini = parseSettings(text).miniToolbar
  let ai = aiAccessSetting(text)
  let folders = aiFoldersSetting(text)
  let tray = keepInTraySetting(text, process.platform)
  let notice = trayNoticeShownSetting(text)
  let auto = autoUpdateSetting(text)
  let size = uiSizeSetting(text)
  /** Change some settings in the file, keeping whatever else it holds. */
  const save = (patch: Record<string, unknown>): void =>
    void (async () => {
      let all: Record<string, unknown> = {}
      try {
        const old: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
        if (old && typeof old === 'object') all = old as Record<string, unknown>
      } catch {
        // Missing or unreadable: start a new file.
      }
      const tmp = `${file}.tmp-${process.pid}`
      await fs.writeFile(tmp, JSON.stringify({ ...all, ...patch }, null, 2), 'utf8')
      await fs.rename(tmp, file)
    })().catch((err) => console.error('Could not save settings:', err))
  nativeTheme.themeSource = 'dark'

  return {
    background: () => WINDOW_BACKGROUND,
    // The page keeps its own copy of this choice; this one is for the tick in the View menu.
    miniToolbar: () => mini,
    setMiniToolbar: (on) => {
      mini = on
      save({ miniToolbar: on })
    },
    aiAccess: () => ai,
    setAiAccess: (on) => {
      ai = on
      save({ aiAccess: on })
    },
    aiFolders: () => folders,
    setAiFolders: (list) => {
      folders = list
      save({ aiFolders: list })
    },
    // Spec M4: X keeps SciStage in the tray while AI access is on (default on), and the first hide says so once.
    keepInTray: () => tray,
    setKeepInTray: (on) => {
      tray = on
      save({ keepInTray: on })
    },
    trayNoticeShown: () => notice,
    setTrayNoticeShown: () => {
      notice = true
      save({ trayNoticeShown: true })
    },
    // Download updates in the background and install them at the next quit (default on).
    autoUpdate: () => auto,
    setAutoUpdate: (on) => {
      auto = on
      save({ autoUpdate: on })
    },
    // View > Interface size: the zoom of the app's own window only (UI audit W3).
    uiSize: () => size,
    setUiSize: (s) => {
      size = s
      save({ uiSize: s })
    }
  }
}

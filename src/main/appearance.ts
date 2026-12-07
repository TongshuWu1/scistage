import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { readFileSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { parseSettings, resolveTheme, WINDOW_BACKGROUND, type Appearance, type ResolvedTheme } from '../core/appearance'

/**
 * View > Appearance: Light, Dark or Match Windows. The choice is kept in settings.json in the
 * app's data folder. Every window is told the theme before it draws (the preload asks for it
 * synchronously) and again whenever it changes, so nothing flashes and nothing is left behind.
 */
export function setupAppearance(onChange: () => void): { get: () => Appearance; set: (a: Appearance) => void; theme: () => ResolvedTheme; background: () => string } {
  const file = join(app.getPath('userData'), 'settings.json')
  let text: string | null = null
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    // No settings yet: the defaults apply.
  }
  let choice = parseSettings(text).appearance
  // Native menus, dialogs and the title bar follow the same choice.
  nativeTheme.themeSource = choice
  const theme = (): ResolvedTheme => resolveTheme(choice, nativeTheme.shouldUseDarkColors)

  const tellWindows = (): void => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('theme:changed', theme())
    onChange()
  }
  // "Match Windows" follows the system live.
  nativeTheme.on('updated', tellWindows)
  ipcMain.on('theme:get', (e) => {
    e.returnValue = theme()
  })

  return {
    get: () => choice,
    theme,
    background: () => WINDOW_BACKGROUND[theme()],
    set: (a) => {
      if (a === choice) return
      choice = a
      nativeTheme.themeSource = a
      // Keep whatever else the file holds.
      void (async () => {
        let all: Record<string, unknown> = {}
        try {
          const old: unknown = JSON.parse(await fs.readFile(file, 'utf8'))
          if (old && typeof old === 'object') all = old as Record<string, unknown>
        } catch {
          // Missing or unreadable: start a new file.
        }
        const tmp = `${file}.tmp-${process.pid}`
        await fs.writeFile(tmp, JSON.stringify({ ...all, appearance: a }, null, 2), 'utf8')
        await fs.rename(tmp, file)
      })().catch((err) => console.error('Could not save settings:', err))
      // themeSource fires "updated" only when the resolved theme changes; tell the windows either way.
      tellWindows()
    }
  }
}

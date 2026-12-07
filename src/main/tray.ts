import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { trayMenu, trayStatus, type AppKind } from '../core/tray'

/** The tray icons, one per Windows display scale (100, 125, 150, 200 %), shipped in resources/tray. */
const SIZES: [scale: number, px: number][] = [
  [1, 16],
  [1.25, 20],
  [1.5, 24],
  [2, 32]
]

function trayIcon(): NativeImage {
  const dir = app.isPackaged ? join(process.resourcesPath, 'tray') : join(app.getAppPath(), 'resources', 'tray')
  const image = nativeImage.createEmpty()
  for (const [scaleFactor, px] of SIZES) {
    try {
      image.addRepresentation({ scaleFactor, width: px, height: px, buffer: readFileSync(join(dir, `tray-${px}.png`)) })
    } catch {
      // A missing size: Windows scales one of the others.
    }
  }
  return image
}

export interface TrayView {
  kinds: AppKind[]
  hidden: boolean
  changes: number
}

/**
 * The tray icon and its menu (spec M4 section 2). It exists exactly while tray mode is active (R1, read live):
 * refresh() is called whenever AI access, the tray setting, the connections or the window's state change.
 */
export function setupTray(o: { active: () => boolean; view: () => TrayView; open: () => void; quit: () => void }): { refresh: () => void; destroy: () => void; labels: () => string[] | null } {
  let tray: Tray | null = null
  let labels: string[] | null = null

  function refresh(): void {
    if (!o.active()) return destroy()
    if (!tray) {
      tray = new Tray(trayIcon())
      // Left click and double click both open the window (R5); the right click shows the menu (Windows default).
      tray.on('click', () => o.open())
      tray.on('double-click', () => o.open())
    }
    const view = o.view()
    tray.setToolTip(`SciStage\n${trayStatus(view.kinds)}`)
    const items = trayMenu(view)
    labels = items.map((i) => i.label)
    tray.setContextMenu(
      Menu.buildFromTemplate(
        items.map((i) => {
          if (i.kind === 'separator') return { type: 'separator' as const }
          if (i.kind === 'open') return { label: i.label, click: () => o.open() }
          if (i.kind === 'quit') return { label: i.label, click: () => o.quit() }
          return { label: i.label, enabled: false }
        })
      )
    )
    // Spec M4 asks for "Open SciStage" in bold as the default item; Electron's menus have no way to mark one.
  }

  function destroy(): void {
    tray?.destroy()
    tray = null
    labels = null
  }

  return { refresh, destroy, labels: () => labels }
}

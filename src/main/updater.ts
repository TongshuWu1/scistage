import { app, type BrowserWindow } from 'electron'
import electronUpdater from 'electron-updater'

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

const { autoUpdater } = electronUpdater

/**
 * Update flow: the app checks GitHub Releases and tells the user a new version exists.
 * With "Download updates automatically" on (the default) it downloads it in the background,
 * and the installer runs silently when SciStage quits (autoInstallOnAppQuit). With it off it
 * only reminds: it downloads when the user clicks. Either way "Restart and install" stays.
 * Updates work for the installed (setup wizard) version, not the portable zip.
 * `onReady` runs when a download finished that the person asked for (a check or a download by hand).
 */
export function setupUpdater(getWindow: () => BrowserWindow | null, onReady: () => void = () => undefined, autoDownload: () => boolean = () => false): {
  check: (manual: boolean) => void
  download: () => void
  install: () => void
} {
  let version = ''
  let manualCheck = false
  const send = (s: UpdateStatus): void => getWindow()?.webContents.send('update:status', s)

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('checking-for-update', () => send({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => send({ state: 'none' }))
  autoUpdater.on('update-available', (info) => {
    version = info.version
    send({ state: 'available', version })
    // In the background: the window shows the progress, and the update installs at the next quit.
    if (autoDownload()) void autoUpdater.downloadUpdate().catch(() => undefined)
  })
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', version, percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', () => {
    send({ state: 'ready', version })
    // "Restart to update" is in the window, so a window in the tray comes back for it (spec M4, R8), but only
    // when the person asked for it: a download that started by itself never brings the window out of the tray.
    if (manualCheck) onReady()
  })
  autoUpdater.on('error', (err) => {
    // A failed background check (offline, no release yet) should stay quiet.
    if (manualCheck) send({ state: 'error', message: err?.message?.split('\n')[0] ?? 'Update check failed' })
    else send({ state: 'idle' })
  })

  return {
    check(manual) {
      manualCheck = manual
      if (!app.isPackaged) {
        if (manual) send({ state: 'error', message: 'Updates are only available in the installed app.' })
        return
      }
      void autoUpdater
        .checkForUpdates()
        .then((result) => {
          // null means this build cannot self-update (e.g. an unpacked or unsupported package).
          if (result === null && manual) send({ state: 'error', message: 'This build cannot update itself. Download the latest installer from GitHub.' })
        })
        .catch(() => undefined)
    },
    download() {
      manualCheck = true
      void autoUpdater.downloadUpdate().catch(() => undefined)
    },
    install() {
      // Silent install (no setup wizard: it reuses the existing install folder),
      // then start the new version straight away.
      autoUpdater.quitAndInstall(true, true)
    }
  }
}

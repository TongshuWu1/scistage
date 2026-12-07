import { app, ipcMain, shell, type WebContents } from 'electron'
import log from 'electron-log/main'
import { join } from 'node:path'
import { rotate } from './logRotate'

/**
 * The app's log: errors and warnings of the main process and of every page, in userData/logs.
 * It is for finding out what went wrong on someone's computer, so it holds events and errors only,
 * never what a presentation says. Messages are cut short for the same reason.
 *
 * The file rotates at 1 MB and three files are kept: main.log, main.1.log, main.2.log.
 */
export const LOG_MAX_BYTES = 1024 * 1024
/** Longer messages are cut: an error message can quote a piece of the deck, and a log line needs no more. */
const MAX_MESSAGE = 600

export const logDir = (): string => join(app.getPath('userData'), 'logs')

const clip = (s: string): string => (s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE)}…` : s)

let started = false

/** Set up the log. Call once, before anything that may fail. */
export function setupLogging(): typeof log {
  if (started) return log
  started = true
  log.transports.file.level = 'info'
  log.transports.file.maxSize = LOG_MAX_BYTES
  log.transports.file.resolvePathFn = () => join(logDir(), 'main.log')
  log.transports.file.archiveLogFn = (f) => rotate(f.toString())
  // The terminal gets warnings and errors only, as before.
  log.transports.console.level = 'warn'
  log.errorHandler.startCatching({ showDialog: false })

  app.on('ready', () => log.info(`SciStage ${app.getVersion()} started (Electron ${process.versions.electron}, ${process.platform} ${process.arch})`))
  app.on('render-process-gone', (_e, _wc, d) => log.error(`A page stopped: ${d.reason} (exit code ${d.exitCode})`))
  app.on('child-process-gone', (_e, d) => log.error(`A helper process stopped: ${d.type} ${d.reason} (exit code ${d.exitCode})`))
  // Warnings and errors written by any page (the editor, the slide show, the unseen export windows),
  // including uncaught errors, which Chromium reports this way.
  app.on('web-contents-created', (_e, wc) => watchPage(wc))

  ipcMain.on('log:openFolder', () => void openLogFolder())
  return log
}

function watchPage(wc: WebContents): void {
  wc.on('console-message', (e) => {
    if (e.level !== 'warning' && e.level !== 'error') return
    const where = e.sourceId ? ` (${e.sourceId.replace(/^.*[\\/]/, '')}:${e.lineNumber})` : ''
    const page = pageName(wc)
    const text = `[${page}] ${clip(e.message)}${where}`
    if (e.level === 'error') log.error(text)
    else log.warn(text)
  })
}

/** Which page wrote: the editor, or one of the helper windows (?mode=print, ?mode=audience…). */
function pageName(wc: WebContents): string {
  try {
    const mode = new URL(wc.getURL()).searchParams.get('mode')
    return mode ?? 'editor'
  } catch {
    return 'page'
  }
}

/** Help > Open log folder. */
export async function openLogFolder(): Promise<string> {
  const dir = logDir()
  // The folder may not exist yet if nothing has been written; write a line so there is something to see.
  log.info('Log folder opened')
  return shell.openPath(dir)
}

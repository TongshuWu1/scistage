import { app, ipcMain, shell } from 'electron'
import { existsSync, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Help > About: the version, and the licences of what ships inside SciStage.
 * The texts live in licenses/ (packaged with the app): the fonts and icons have a file each (see licenses/README.md),
 * and every npm package is in libraries.json and THIRD-PARTY-NOTICES.txt, written by scripts/collect-licenses.mjs.
 */
const licencesDir = (): string => join(app.getAppPath(), 'licenses')
/** Electron puts Chromium's notices next to the program. */
const chromiumNotices = (): string => join(dirname(process.execPath), 'LICENSES.chromium.html')

/** The fonts and icons. Their licence texts are the files named here. */
const ASSETS = [
  { name: 'Source Sans 3', what: 'Slide font', licence: 'OFL-1.1', file: 'source-sans-3-OFL.txt' },
  { name: 'Source Serif 4', what: 'Slide font', licence: 'OFL-1.1', file: 'source-serif-4-OFL.txt' },
  { name: 'Source Code Pro', what: 'Slide font', licence: 'OFL-1.1', file: 'source-code-pro-OFL.txt' },
  { name: 'Inter', what: 'Interface font', licence: 'OFL-1.1', file: 'inter-OFL.txt' },
  { name: 'Space Grotesk', what: 'The word "SciStage"', licence: 'OFL-1.1', file: 'space-grotesk-OFL.txt' },
  { name: 'Lucide', what: 'Icons', licence: 'ISC', file: 'lucide-ISC.txt' }
] as const

export interface AboutInfo {
  version: string
  electron: string
  chrome: string
  node: string
  assets: { name: string; what: string; licence: string; file: string }[]
  libraries: { name: string; version: string; licence: string }[]
  chromiumNotices: boolean
}

export function setupHelp(): void {
  ipcMain.handle('about:info', async (): Promise<AboutInfo> => {
    const libraries = await fs
      .readFile(join(licencesDir(), 'libraries.json'), 'utf8')
      .then((t) => JSON.parse(t) as AboutInfo['libraries'])
      .catch(() => [])
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      assets: [...ASSETS],
      libraries,
      chromiumNotices: existsSync(chromiumNotices())
    }
  })
  /** One licence text: a font's or the icons' file, or 'libraries' for all the npm packages. Only these names are read. */
  ipcMain.handle('about:licence', async (_e, which: unknown): Promise<string> => {
    const file = which === 'libraries' ? 'THIRD-PARTY-NOTICES.txt' : ASSETS.find((a) => a.file === which)?.file
    if (!file) return ''
    return fs.readFile(join(licencesDir(), file), 'utf8').catch(() => 'The licence text is missing from this installation.')
  })
  ipcMain.on('about:chromium', () => {
    if (existsSync(chromiumNotices())) void shell.openPath(chromiumNotices())
  })
}

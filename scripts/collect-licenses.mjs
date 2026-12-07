// Writes licenses/libraries.json and licenses/THIRD-PARTY-NOTICES.txt: every npm package whose code ships
// inside SciStage, with its licence text. Help > About reads them. Run it after changing dependencies:
//   node scripts/collect-licenses.mjs
// Fonts and icons have their own files in licenses/ (see licenses/README.md); they are listed here too.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/**
 * Packages bundled into the app by Vite (they are devDependencies only because the bundle carries them),
 * plus every runtime dependency, which ships in the installer's node_modules.
 */
const BUNDLED = ['react', 'react-dom', 'katex', 'zod', 'lucide-react', '@tiptap/core', '@tiptap/pm', '@tiptap/starter-kit', '@tiptap/extension-subscript', '@tiptap/extension-superscript']
const roots = [...BUNDLED, ...Object.keys(pkgJson.dependencies ?? {})]

const dirOf = (name) => join(root, 'node_modules', name)
const seen = new Map()
function visit(name) {
  if (seen.has(name)) return
  const dir = dirOf(name)
  if (!existsSync(join(dir, 'package.json'))) return
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  seen.set(name, { name, version: p.version, licence: typeof p.license === 'string' ? p.license : p.license?.type ?? 'see text', dir })
  for (const d of Object.keys(p.dependencies ?? {})) visit(d)
  for (const d of Object.keys(p.peerDependencies ?? {})) if (!p.peerDependenciesMeta?.[d]?.optional) visit(d)
}
roots.forEach(visit)

const licenceText = (dir) => {
  const f = readdirSync(dir).find((n) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(n))
  return f ? readFileSync(join(dir, f), 'utf8').trim() : null
}

const entries = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
const notices = []
const list = []
for (const e of entries) {
  const text = licenceText(e.dir)
  list.push({ name: e.name, version: e.version, licence: e.licence })
  notices.push(`${'='.repeat(72)}\n${e.name} ${e.version} (${e.licence})\n${'='.repeat(72)}\n\n${text ?? `Licence: ${e.licence}. The package has no licence file; see its package.json.`}\n`)
}
// Electron itself (MIT) and Chromium: Electron's own LICENSE, and Chromium's notices ship next to SciStage.exe as LICENSES.chromium.html.
const electron = JSON.parse(readFileSync(join(dirOf('electron'), 'package.json'), 'utf8'))
list.unshift({ name: 'electron', version: electron.version, licence: 'MIT' })
notices.unshift(`${'='.repeat(72)}\nelectron ${electron.version} (MIT)\n${'='.repeat(72)}\n\n${licenceText(dirOf('electron'))}\n\nChromium and the other parts of Electron: see LICENSES.chromium.html in the SciStage install folder.\n`)

writeFileSync(join(root, 'licenses', 'libraries.json'), JSON.stringify(list, null, 1) + '\n')
writeFileSync(join(root, 'licenses', 'THIRD-PARTY-NOTICES.txt'), notices.join('\n'))
console.log(`${list.length} packages`)

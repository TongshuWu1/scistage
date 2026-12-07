// Prepares what an exported presentation needs besides the player itself:
//   out/player/fonts/*.woff2   the slide fonts (latin, latin-ext and Greek subsets) and the KaTeX fonts
//   out/player/fonts.json      one entry per font file, for writing @font-face rules
//   out/player/katex.css       KaTeX's stylesheet without its own @font-face rules
// Run after the player build (see "build" in package.json).
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'out', 'player')
const fontsOut = join(out, 'fonts')
mkdirSync(fontsOut, { recursive: true })

/** Subsets to ship. Greek is there because science slides are full of γ, π and μ. */
const SUBSETS = ['latin', 'latin-ext', 'greek']
const fonts = []

for (const pkg of ['source-sans-3', 'source-serif-4', 'source-code-pro']) {
  const dir = join(root, 'node_modules', '@fontsource-variable', pkg)
  for (const sheet of ['wght.css', 'wght-italic.css']) {
    const css = readFileSync(join(dir, sheet), 'utf8')
    for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
      const get = (prop) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))?.[1].trim()
      const file = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/)?.[1]
      const subset = file?.match(new RegExp(`^${pkg}-(.+)-wght-(normal|italic)\\.woff2$`))?.[1]
      if (!file || !subset || !SUBSETS.includes(subset)) continue
      copyFileSync(join(dir, 'files', file), join(fontsOut, file))
      fonts.push({
        family: get('font-family').replace(/['"]/g, ''),
        style: get('font-style'),
        weight: get('font-weight'),
        format: 'woff2-variations',
        unicodeRange: get('unicode-range'),
        file
      })
    }
  }
}
const sourceCount = fonts.length
if (sourceCount !== 3 * 2 * SUBSETS.length) throw new Error(`Expected ${3 * 2 * SUBSETS.length} slide font files, found ${sourceCount}. Did @fontsource-variable change its file names?`)

const katexDir = join(root, 'node_modules', 'katex', 'dist')
const katexCss = readFileSync(join(katexDir, 'katex.min.css'), 'utf8')
const faces = katexCss.match(/@font-face{[^}]*}/g) ?? []
for (const block of faces) {
  const get = (prop) => block.match(new RegExp(`${prop}:([^;}]+)`))?.[1].trim()
  const file = block.match(/url\(fonts\/([^)]+\.woff2)\)/)?.[1]
  if (!file) throw new Error('A KaTeX font has no woff2 file.')
  copyFileSync(join(katexDir, 'fonts', file), join(fontsOut, file))
  fonts.push({ family: get('font-family').replace(/['"]/g, ''), style: get('font-style'), weight: get('font-weight'), format: 'woff2', file })
}
if (faces.length === 0) throw new Error('No KaTeX fonts found.')

const stripped = katexCss.replace(/@font-face{[^}]*}/g, '')
if (/url\(/.test(stripped)) throw new Error('KaTeX stylesheet still refers to files after removing its fonts.')
writeFileSync(join(out, 'katex.css'), stripped)
writeFileSync(join(out, 'fonts.json'), JSON.stringify(fonts, null, 1))
console.log(`player resources: ${sourceCount} slide font files, ${faces.length} KaTeX font files`)

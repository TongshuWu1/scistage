// The app's interface takes every colour from theme/tokens.css (spec V6). This check fails if a
// colour value turns up anywhere else in src/renderer/src. Slide content is separate: its fixed
// colours live in theme/deck.css, and deck defaults in src/core.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'src', 'renderer', 'src')
const ALLOWED = new Set(['theme/tokens.css', 'theme/deck.css'])
// #rgb, #rgba, #rrggbb or #rrggbbaa, and rgb()/rgba()/hsl() colour functions.
const COLOR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?)\(/g

const files = []
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(css|tsx?|html)$/.test(n)) files.push(p) } }
walk(dir)

const found = []
for (const file of files) {
  const rel = relative(dir, file).replaceAll('\\', '/')
  if (ALLOWED.has(rel)) continue
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    // HTML entities such as &#8203; and ids in comments are not colours; skip comment lines.
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    for (const m of line.matchAll(COLOR)) if (line[m.index - 1] !== '&') found.push(`${rel}:${i + 1}  ${m[0]}  ${line.trim().slice(0, 100)}`)
  })
}
if (found.length > 0) {
  console.error(`Colour values outside theme/tokens.css and theme/deck.css (${found.length}):\n` + found.join('\n'))
  console.error('\nUse a token (var(--…)) instead, or add one to tokens.css.')
  process.exit(1)
}
console.log(`No colour values outside the token files (${files.length} files checked).`)
